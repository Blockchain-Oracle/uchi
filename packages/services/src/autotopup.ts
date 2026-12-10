/**
 * Auto top-up (acceptance/S06.md D-S06-1…7). "Keep Mum's meter topped up": one saved bill, paid on a schedule, inside
 * an allowance on Aevum whose spender is this auto top-up's own keeper key (child `keyIndex` of the agent master,
 * drawn from the AI apps' sequence so no two grants share a key; only the worker signs). Turn on, Change and Stop are
 * one Face ID each (the S05 operations); Skip, Pause and Resume are the scheduler's own records. Every run is checked
 * off chain first (name, biller, balance, the period's room), so nothing moves when it can't happen; then the worker
 * signs `PayBill` with the keeper key and relays `payBillWithSig`, and fulfilment is the S02 path.
 */
import type {
  AssertionJSON,
  AutoPreparedAnswer,
  AutoRunView,
  AutoSubmitAnswer,
  AutoTermsRequest,
  AutoTopupView,
  BillAsk,
} from "@uchi/api"
import {
  type Allowance,
  addresses,
  allowanceIdOf,
  allowancesAbi,
  billProofOf,
  billsRootOf,
  challengeFromHash,
  encodePasskeySignature,
  fromBrowserAssertion,
  payBillTypedData,
  type RpcUserOp,
  recipientHash,
  verifyPasskeySignature,
} from "@uchi/chain"
import {
  ALL_TEST_NUMBERS,
  AUTO_LIMITS,
  NO_SCHEDULE_KINDS,
  PASSKEY_TIMEOUT_MS,
  TEST_CONTACT_PHONE,
} from "@uchi/config"
import {
  balanceRetryAt,
  billerRetryAt,
  type ConditionId,
  capWaitFrom,
  formatNaira,
  formatUsd,
  lagosDate,
  nameMoved,
  nextRuns,
  type PaymentStatus,
  parseDueDate,
  usdForKobo,
  validSchedule,
} from "@uchi/core"
import {
  type AutoPending,
  type AutoSchedule,
  account,
  autoRun,
  autoTopup,
  type Db,
  payment,
  quote,
  savedBill,
  userOp,
} from "@uchi/db"
import { localeTag, t } from "@uchi/i18n"
import { and, desc, eq, inArray, isNull, lt, max, ne, sql } from "drizzle-orm"
import { erc20Abi, type Hex, zeroAddress } from "viem"
import type { z } from "zod"
import { agentKeyAccount, agentKeyAddress } from "./agent-keys.ts"
import { chainAllowance } from "./agents.ts"
import { passkeysOf, type Viewer } from "./auth.ts"
import { availableOf } from "./cards.ts"
import {
  BundlerError,
  balanceOf,
  bundler,
  getUserOpReceipt,
  hasCode,
  headBlock,
  publicClient,
  readOrders,
} from "./chain.ts"
import { newId, random32 } from "./crypto.ts"
import { env } from "./env.ts"
import { enqueue, QUEUES } from "./jobs.ts"
import { LaneBusy, Refused, send } from "./lanes.ts"
import { checkNumber } from "./name-check.ts"
import { addNotice } from "./notices.ts"
import { notify, topics } from "./notify.ts"
import { payingPaused } from "./ops.ts"
import { buildOperation, dropStaleOperations } from "./pay.ts"
import { applyChain, movePayment } from "./payments.ts"
import { makePreview, price, signQuote, storedOrder } from "./quotes.ts"
import { latestRate } from "./rates.ts"

export type AutoRow = typeof autoTopup.$inferSelect
type SavedBillRow = typeof savedBill.$inferSelect

type Condition = { kind: "condition"; id: ConditionId; values: Record<string, string> }
const condition = (id: ConditionId, values: Record<string, string | number> = {}): Condition => ({
  kind: "condition",
  id,
  values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)])),
})

const DAY_MS = 86_400_000
const PERIOD_S = 2_592_000
/** A payment still on its way: the next run waits for it (onchain-architecture C2). */
const OPEN: PaymentStatus[] = [
  "signing",
  "held",
  "sent",
  "taking_longer",
  "unresolved",
  "refunding",
]
const FINAL: PaymentStatus[] = [
  "delivered",
  "delivered_after_refund",
  "refunded",
  "reclaimed",
  "not_funded",
]
const shortDate = (d: Date | number) =>
  new Date(d).toLocaleDateString(localeTag(), {
    day: "numeric",
    month: "short",
    timeZone: "Africa/Lagos",
  })
const dayName = (d: Date | number) =>
  new Date(d).toLocaleDateString(localeTag(), {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "Africa/Lagos",
  })

const requiredApproval = (address: Hex) =>
  publicClient().readContract({
    address: addresses.allowances,
    abi: allowancesAbi,
    functionName: "requiredApproval",
    args: [address],
  }) as Promise<bigint>

async function ownAuto(db: Db, accountId: string, id: string): Promise<AutoRow | null> {
  const [r] = await db
    .select()
    .from(autoTopup)
    .where(and(eq(autoTopup.id, id), eq(autoTopup.accountId, accountId)))
  return r ?? null
}

/** The bill each run asks for, from the saved bill and the chosen amount or plan. */
function askFor(
  bill: SavedBillRow,
  terms: { kobo?: string | undefined; plan?: string | undefined },
  contactPhone: string | null,
): BillAsk | null {
  const phone =
    contactPhone ?? (ALL_TEST_NUMBERS.includes(bill.number) ? TEST_CONTACT_PHONE : undefined)
  const base = { kind: bill.kind, serviceId: bill.serviceId, number: bill.number } as BillAsk
  switch (bill.kind) {
    case "electricity":
      if (!terms.kobo) return null
      return {
        ...base,
        variant: bill.variant ?? "prepaid",
        kobo: terms.kobo,
        ...(phone ? { phone } : {}),
      }
    case "airtime":
      return terms.kobo ? { ...base, kobo: terms.kobo } : null
    case "data":
      return terms.plan ? { ...base, plan: terms.plan } : null
    case "tv":
      if (bill.serviceId === "showmax") return terms.plan ? { ...base, plan: terms.plan } : null
      if (terms.plan)
        return { ...base, variant: "change", plan: terms.plan, ...(phone ? { phone } : {}) }
      return terms.kobo
        ? { ...base, variant: "renew", kobo: terms.kobo, ...(phone ? { phone } : {}) }
        : null
    default:
      return null
  }
}

/** The due date VTpass gives for a decoder, when it gives one (YYYY-MM-DD). */
async function dueDateOf(db: Db, bill: Pick<SavedBillRow, "serviceId" | "number" | "kind">) {
  if (bill.kind !== "tv" || bill.serviceId === "showmax") return null
  const r = await checkNumber(db, { serviceId: bill.serviceId, number: bill.number }).catch(
    () => null,
  )
  if (r?.kind !== "found") return null
  return parseDueDate(r.dueDate)
}

/**
 * The latest date a run was started for. Run now takes the next date early, so a schedule set again (Change, Resume,
 * a confirmed name) starts after it: no date runs twice, and none is stuck behind the slot it already used.
 */
async function lastSlot(db: Db, autoTopupId: string): Promise<number> {
  const [r] = await db
    .select({ at: max(autoRun.slotAt) })
    .from(autoRun)
    .where(eq(autoRun.autoTopupId, autoTopupId))
  return r?.at ? new Date(r.at).getTime() : 0
}

/** The next run after `after`, leaving out a skipped one. */
function nextAfter(row: Pick<AutoRow, "schedule" | "skippedRunAt" | "dueDate">, after: number) {
  const runs = nextRuns(row.schedule, after, 3, row.dueDate)
  const skipped = row.skippedRunAt?.getTime()
  const next = runs.find((t) => t !== skipped)
  return next === undefined ? null : new Date(next)
}

// ------------------------------------------------------------------ Turn on, Change, Stop (Face ID)

/** Turn on (or Change): the terms become one operation for Face ID (revoke the old one when changing). */
export async function prepareAuto(
  db: Db,
  viewer: Viewer,
  terms: AutoTermsRequest,
): Promise<AutoPreparedAnswer> {
  await dropStaleOperations(db, viewer.accountId)
  await dropStaleAutos(db, viewer.accountId)
  const keys = await passkeysOf(db, viewer.accountId)
  const key = keys[0]
  if (!key) return condition("session-expired")

  const [bill] = await db
    .select()
    .from(savedBill)
    .where(and(eq(savedBill.id, terms.savedBillId), eq(savedBill.accountId, viewer.accountId)))
  if (!bill) return condition("auto-terms")
  if (NO_SCHEDULE_KINDS.includes(bill.kind)) return condition("kind-no-schedule")

  let existing: AutoRow | null = null
  if (terms.autoTopupId) {
    existing = await ownAuto(db, viewer.accountId, terms.autoTopupId)
    if (existing?.state !== "active" || existing.savedBillId !== bill.id)
      return condition("auto-terms")
    if (existing.pending) return condition("another-tab")
  } else {
    const [{ n }] = (await db
      .select({ n: sql<number>`count(*)::int` })
      .from(autoTopup)
      .where(
        and(
          eq(autoTopup.accountId, viewer.accountId),
          inArray(autoTopup.state, ["signing", "active"]),
        ),
      )) as [{ n: number }]
    if (n >= AUTO_LIMITS.perAccount) return condition("auto-terms")
  }

  const schedule = terms.schedule as AutoSchedule
  if (!validSchedule(schedule)) return condition("auto-terms")
  if (schedule.every === "tv-due" && (bill.kind !== "tv" || bill.serviceId === "showmax"))
    return condition("auto-terms")
  const [acct] = await db
    .select({ contactPhone: account.contactPhone })
    .from(account)
    .where(eq(account.id, viewer.accountId))
  const ask = askFor(bill, terms, acct?.contactPhone ?? null)
  if (!ask) return condition("auto-terms")

  // priced now, exactly as a run will be: the biller, the rate, the name
  const now = Date.now()
  const priced = await price(db, ask, now)
  if ("kind" in priced) {
    if (priced.kind === "condition") return condition(priced.id, priced.values)
    return condition("auto-terms")
  }
  if (nameMoved(bill.verifiedName, priced.verifiedName))
    return condition("name-changed", {
      label: bill.label,
      newName: priced.verifiedName ?? "",
      savedName: bill.verifiedName ?? "",
    })
  const dueDate = schedule.every === "tv-due" ? await dueDateOf(db, bill) : null
  if (schedule.every === "tv-due" && !dueDate)
    return condition("tv-due-unknown", { biller: priced.bill.productName })
  const from = existing ? Math.max(now, await lastSlot(db, existing.id)) : now
  const first = nextAfter({ schedule, skippedRunAt: null, dueDate }, from)
  if (!first) return condition("tv-due-unknown", { biller: priced.bill.productName })

  const ceiling = BigInt(terms.ceiling)
  const endsAt = terms.endsAt
    ? new Date(terms.endsAt)
    : new Date(now + AUTO_LIMITS.defaultDays * DAY_MS)
  const days = (endsAt.getTime() - now) / DAY_MS
  if (ceiling < priced.usd || days < 1 || days > AUTO_LIMITS.maxDays || endsAt <= first)
    return condition("auto-terms")
  // one run's dollars with room for the rate to move, never more than the ceiling
  const margin = (priced.usd * AUTO_LIMITS.maxPerSpendPercent + 99n) / 100n
  const maxPerSpend = margin < ceiling ? margin : ceiling

  const keyIndex =
    existing?.keyIndex ??
    (
      (await db.execute(
        sql`select nextval(pg_get_serial_sequence('app.oauth_grant', 'key_index'))::int as n`,
      )) as unknown as [{ n: number }]
    )[0].n
  const keeper = agentKeyAddress(keyIndex)
  const rh = recipientHash(bill.serviceId, bill.number, viewer.recipientSalt)

  const nowS = Number((await publicClient().getBlock({ blockTag: "latest" })).timestamp)
  const end = Math.floor(endsAt.getTime() / 1000)
  const periods = Math.max(1, Math.ceil((end - nowS) / PERIOD_S))
  const a: Allowance = {
    account: viewer.address,
    spender: keeper,
    cardKey: zeroAddress,
    capPerPeriod: ceiling,
    maxPerSpend,
    // money that comes back returns to its period, never to the lifetime: one period more leaves room for it
    lifetimeCap: ceiling * BigInt(periods + 1),
    period: PERIOD_S,
    start: nowS - 5,
    end,
    billsRoot: billsRootOf([rh]),
    shopKinds: 0n,
    salt: BigInt(random32()),
  }
  const chainId = allowanceIdOf(a)
  const [required, old] = await Promise.all([
    requiredApproval(viewer.address),
    existing ? chainAllowance(existing.allowanceId) : Promise.resolve(null),
  ])
  const revokeOld = !!old && !old.revoked
  const oldLeft = revokeOld && old ? old.lifetimeCap - old.spentLifetime : 0n
  const deployed = await hasCode(viewer.address)
  const { op, hash } = await buildOperation(
    viewer.address,
    { qx: key.qx as Hex, qy: key.qy as Hex },
    [
      ...(revokeOld && existing
        ? [
            {
              to: addresses.allowances,
              abi: allowancesAbi,
              functionName: "revoke",
              args: [existing.allowanceId as Hex],
            },
          ]
        : []),
      {
        to: addresses.tusd8,
        abi: erc20Abi,
        functionName: "approve",
        args: [addresses.allowances, required - oldLeft + a.lifetimeCap],
      },
      { to: addresses.allowances, abi: allowancesAbi, functionName: "approve", args: [a] },
    ],
    deployed ? null : { qx: key.qx as Hex, qy: key.qy as Hex, salt: BigInt(key.factorySalt) },
  )

  const fields = {
    allowanceId: chainId,
    capPerPeriod: a.capPerPeriod,
    maxPerSpend: a.maxPerSpend,
    lifetimeCap: a.lifetimeCap,
    period: a.period,
    startsAt: new Date(a.start * 1000),
    endsAt: new Date(a.end * 1000),
    ask: ask as Record<string, unknown>,
    planName: priced.bill.planName,
    kobo: priced.bill.kobo,
    schedule,
    headsUp: terms.headsUp,
    nextRunAt: first,
  }
  const id = existing?.id ?? newId("at")
  try {
    await db.transaction(async (tx) => {
      if (existing) {
        const pending: AutoPending = {
          userOpHash: hash,
          ...fields,
          capPerPeriod: fields.capPerPeriod.toString(),
          maxPerSpend: fields.maxPerSpend.toString(),
          lifetimeCap: fields.lifetimeCap.toString(),
          startsAt: fields.startsAt.toISOString(),
          endsAt: fields.endsAt.toISOString(),
          kobo: fields.kobo.toString(),
          nextRunAt: first.toISOString(),
        }
        await tx.update(autoTopup).set({ pending }).where(eq(autoTopup.id, existing.id))
      } else {
        await tx.insert(autoTopup).values({
          id,
          accountId: viewer.accountId,
          savedBillId: bill.id,
          state: "signing",
          keyIndex,
          keeper,
          recipientHash: rh,
          dueDate,
          ...fields,
        })
      }
      await tx.insert(userOp).values({
        hash,
        accountId: viewer.accountId,
        subject: id,
        op,
        purpose: existing ? "auto-change" : "auto-grant",
      })
    })
  } catch (e) {
    const code = String(
      (e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code,
    )
    if (code === "23505") return condition("another-tab")
    throw e
  }
  return {
    kind: "ready",
    allowanceId: id,
    userOpHash: hash,
    challenge: challengeFromHash(hash),
    credentialIds: keys.map((k) => k.credentialId),
    rpId: env.rpId(),
    expiresAt: new Date(Date.now() + PASSKEY_TIMEOUT_MS).toISOString(),
  }
}

/** Stop: one Face ID, the account's own `revoke`. */
export async function prepareStopAuto(
  db: Db,
  viewer: Viewer,
  id: string,
): Promise<AutoPreparedAnswer | { kind: "nothing-live" }> {
  await dropStaleOperations(db, viewer.accountId)
  const row = await ownAuto(db, viewer.accountId, id)
  if (row?.state !== "active") return { kind: "nothing-live" }
  const keys = await passkeysOf(db, viewer.accountId)
  const key = keys[0]
  if (!key) return condition("session-expired")
  const onChain = await chainAllowance(row.allowanceId)
  if (!onChain || onChain.revoked) {
    await markStopped(db, row, null)
    return { kind: "nothing-live" }
  }
  const { op, hash } = await buildOperation(
    viewer.address,
    { qx: key.qx as Hex, qy: key.qy as Hex },
    [
      {
        to: addresses.allowances,
        abi: allowancesAbi,
        functionName: "revoke",
        args: [row.allowanceId as Hex],
      },
    ],
    null,
  )
  try {
    await db
      .insert(userOp)
      .values({ hash, accountId: viewer.accountId, subject: id, op, purpose: "auto-stop" })
  } catch (e) {
    const code = String(
      (e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code,
    )
    if (code === "23505") return condition("another-tab")
    throw e
  }
  return {
    kind: "ready",
    allowanceId: id,
    userOpHash: hash,
    challenge: challengeFromHash(hash),
    credentialIds: keys.map((k) => k.credentialId),
    rpId: env.rpId(),
    expiresAt: new Date(Date.now() + PASSKEY_TIMEOUT_MS).toISOString(),
  }
}

/** Face ID was closed: the waiting operation is dropped (a new auto top-up fails; a Change is forgotten). */
export async function cancelAutoOperation(db: Db, viewer: Viewer, id: string): Promise<boolean> {
  const dropped = await db
    .update(userOp)
    .set({ status: "abandoned", endedAt: new Date() })
    .where(
      and(
        eq(userOp.subject, id),
        eq(userOp.accountId, viewer.accountId),
        eq(userOp.status, "prepared"),
      ),
    )
    .returning({ purpose: userOp.purpose })
  if (dropped.length === 0) return false
  if (dropped.some((d) => d.purpose === "auto-grant"))
    await db
      .update(autoTopup)
      .set({ state: "failed" })
      .where(and(eq(autoTopup.id, id), eq(autoTopup.state, "signing")))
  if (dropped.some((d) => d.purpose === "auto-change"))
    await db.update(autoTopup).set({ pending: null }).where(eq(autoTopup.id, id))
  return true
}

/** New auto top-ups whose Face ID never came: failed, so they don't hold a place. */
async function dropStaleAutos(db: Db, accountId?: string) {
  const cutoff = new Date(Date.now() - PASSKEY_TIMEOUT_MS * 2)
  const stale = await db
    .select({ id: autoTopup.id, pending: autoTopup.pending, state: autoTopup.state })
    .from(autoTopup)
    .where(
      and(
        lt(autoTopup.createdAt, cutoff),
        sql`(${autoTopup.state} = 'signing' or ${autoTopup.pending} is not null)`,
        ...(accountId ? [eq(autoTopup.accountId, accountId)] : []),
      ),
    )
  for (const s of stale) {
    const [live] = await db
      .select({ hash: userOp.hash })
      .from(userOp)
      .where(
        and(eq(userOp.subject, s.id), inArray(userOp.status, ["prepared", "sending", "included"])),
      )
      .orderBy(desc(userOp.createdAt))
      .limit(1)
    if (live) continue
    if (s.state === "signing")
      await db.update(autoTopup).set({ state: "failed" }).where(eq(autoTopup.id, s.id))
    else await db.update(autoTopup).set({ pending: null }).where(eq(autoTopup.id, s.id))
  }
}

/** The signed operation: checked, sent and followed for up to 20 s (the sweep finishes a slower one). */
export async function submitAuto(
  db: Db,
  viewer: Viewer,
  id: string,
  assertion: z.infer<typeof AssertionJSON>,
): Promise<AutoSubmitAnswer> {
  const [row] = await db
    .select()
    .from(userOp)
    .where(and(eq(userOp.subject, id), eq(userOp.accountId, viewer.accountId)))
    .orderBy(desc(userOp.createdAt))
    .limit(1)
  if (!row?.purpose.startsWith("auto-")) return { kind: "refused", reason: "not-prepared" }
  if (row.status === "prepared") {
    const keys = await passkeysOf(db, viewer.accountId)
    const key = keys.find((k) => k.credentialId === assertion.id)
    if (!key) return { kind: "refused", reason: "signature" }
    const a = fromBrowserAssertion(assertion.response)
    const hash = row.hash as Hex
    const pub = { qx: key.qx as Hex, qy: key.qy as Hex }
    if (!verifyPasskeySignature(pub, hash, a, { origin: env.appOrigin() }))
      return { kind: "refused", reason: "signature" }
    const op = { ...(row.op as RpcUserOp), signature: encodePasskeySignature(pub, a) }
    const [claimed] = await db
      .update(userOp)
      .set({
        status: "sending",
        signature: op.signature,
        submittedBlock: await headBlock(),
        sentAt: new Date(),
      })
      .where(and(eq(userOp.hash, hash), eq(userOp.status, "prepared")))
      .returning({ hash: userOp.hash })
    if (claimed) {
      if (row.purpose === "auto-stop")
        await db
          .update(autoTopup)
          .set({ state: "stopping" })
          .where(and(eq(autoTopup.id, id), eq(autoTopup.state, "active")))
      try {
        await bundler<Hex>("eth_sendUserOperation", [op, addresses.entryPoint])
      } catch (e) {
        if (e instanceof BundlerError) {
          await settleAutoOperation(db, hash, { success: false, txHash: "" })
          console.error(`bundler refused auto top-up op ${hash}: ${e.message}`)
          return { kind: "refused", reason: "bundler" }
        }
      }
      const deadline = Date.now() + 20_000
      while (Date.now() < deadline) {
        const r = await getUserOpReceipt(hash).catch(() => null)
        if (r) {
          await settleAutoOperation(db, hash, {
            success: r.success,
            txHash: r.receipt.transactionHash,
          })
          break
        }
        await new Promise((res) => setTimeout(res, 1_000))
      }
    }
  }
  return finishAuto(db, viewer, id)
}

/** Where its operation stands now. */
export async function finishAuto(db: Db, viewer: Viewer, id: string): Promise<AutoSubmitAnswer> {
  const row = await ownAuto(db, viewer.accountId, id)
  if (!row) return { kind: "refused", reason: "not-prepared" }
  const [op] = await db
    .select({ status: userOp.status, purpose: userOp.purpose })
    .from(userOp)
    .where(eq(userOp.subject, id))
    .orderBy(desc(userOp.createdAt))
    .limit(1)
  if (!op) return { kind: "refused", reason: "not-prepared" }
  if (op.status === "failed" || op.status === "abandoned") return { kind: "failed" }
  if (op.status !== "included") return { kind: "sent", autoTopupId: id }
  if (op.purpose === "auto-stop")
    return row.state === "stopped"
      ? { kind: "done", autoTopupId: id }
      : { kind: "sent", autoTopupId: id }
  return row.state === "active" && !row.pending
    ? { kind: "done", autoTopupId: id }
    : { kind: "sent", autoTopupId: id }
}

async function markStopped(
  db: Db,
  row: AutoRow,
  txHash: string | null,
  by: "person" | "delete" = "person",
) {
  await db
    .update(autoTopup)
    .set({
      state: "stopped",
      stoppedBy: by,
      revokeTx: txHash,
      stoppedAt: new Date(),
      nextRunAt: null,
      retryAt: null,
      pending: null,
    })
    .where(eq(autoTopup.id, row.id))
  await db
    .update(autoRun)
    .set({ state: "failed", error: "stopped", endedAt: new Date() })
    .where(and(eq(autoRun.autoTopupId, row.id), eq(autoRun.state, "queued")))
  await notify(db, topics.account(row.accountId)).catch(() => undefined)
}

/** An auto top-up operation's outcome (from the page's wait or the sweep). */
export async function settleAutoOperation(
  db: Db,
  hash: string,
  outcome: { success: boolean; txHash: string },
): Promise<void> {
  const [op] = await db.select().from(userOp).where(eq(userOp.hash, hash))
  if (!op?.subject || op.status === "included" || op.status === "failed") return
  await db
    .update(userOp)
    .set({
      status: outcome.success ? "included" : "failed",
      success: outcome.success,
      txHash: outcome.txHash || null,
      endedAt: new Date(),
    })
    .where(eq(userOp.hash, hash))
  const [row] = await db.select().from(autoTopup).where(eq(autoTopup.id, op.subject))
  if (!row) return
  try {
    switch (op.purpose) {
      case "auto-grant": {
        if (!outcome.success) {
          await db.update(autoTopup).set({ state: "failed" }).where(eq(autoTopup.id, row.id))
          return
        }
        await db
          .update(autoTopup)
          .set({ state: "active", approveTx: outcome.txHash })
          .where(eq(autoTopup.id, row.id))
        const [bill] = await db.select().from(savedBill).where(eq(savedBill.id, row.savedBillId))
        await addNotice(db, row.accountId, {
          kind: "auto-on",
          values: {
            label: bill?.label ?? "",
            naira: formatNaira(row.kobo),
            date: row.nextRunAt ? dayName(row.nextRunAt) : "",
          },
          href: `/autopay/${row.id}`,
          dedupe: `auto-on:${row.id}`,
        })
        return
      }
      case "auto-change": {
        const p = row.pending
        if (!outcome.success || !p || p.userOpHash !== hash) {
          await db.update(autoTopup).set({ pending: null }).where(eq(autoTopup.id, row.id))
          return
        }
        await db
          .update(autoTopup)
          .set({
            allowanceId: p.allowanceId,
            capPerPeriod: BigInt(p.capPerPeriod),
            maxPerSpend: BigInt(p.maxPerSpend),
            lifetimeCap: BigInt(p.lifetimeCap),
            period: p.period,
            startsAt: new Date(p.startsAt),
            endsAt: new Date(p.endsAt),
            ask: p.ask,
            planName: p.planName,
            kobo: BigInt(p.kobo),
            schedule: p.schedule,
            headsUp: p.headsUp,
            nextRunAt: p.nextRunAt ? new Date(p.nextRunAt) : null,
            skippedRunAt: null,
            retryAt: null,
            retrySlotAt: null,
            retries: 0,
            // a new ceiling may fix what the old one couldn't; a changed name still needs its Confirm
            ...(row.needs === "name-changed"
              ? {}
              : { needs: null, needsValues: null, needsAt: null }),
            approveTx: outcome.txHash,
            pending: null,
          })
          .where(eq(autoTopup.id, row.id))
        return
      }
      case "auto-stop": {
        if (!outcome.success) {
          await db
            .update(autoTopup)
            .set({ state: "active" })
            .where(and(eq(autoTopup.id, row.id), eq(autoTopup.state, "stopping")))
          return
        }
        await markStopped(db, row, outcome.txHash)
        return
      }
      default:
        return
    }
  } finally {
    await notify(db, topics.account(row.accountId)).catch(() => undefined)
  }
}

// ------------------------------------------------------------------ Skip, Pause, Resume, Run now, Confirm the name

export type AutoAct = "skip" | "unskip" | "pause" | "resume" | "run-now" | "confirm-name"

/** The scheduler's own records: no Face ID (each only does less, or what the person already allowed on chain). */
export async function autoAct(
  db: Db,
  viewer: Viewer,
  id: string,
  act: AutoAct,
  now = Date.now(),
): Promise<{ kind: "ok" } | Condition> {
  const row = await ownAuto(db, viewer.accountId, id)
  if (row?.state !== "active" || row.pending) return condition("another-tab")
  const running = await runningPayment(db, row)
  switch (act) {
    case "skip": {
      if (!row.nextRunAt || row.skippedRunAt) return condition("another-tab")
      if (running) return condition("outcome-unknown", { label: "", id: running })
      const next = nextAfter(
        { schedule: row.schedule, skippedRunAt: row.nextRunAt, dueDate: row.dueDate },
        row.nextRunAt.getTime() - 1,
      )
      await db
        .update(autoTopup)
        .set({
          skippedRunAt: row.nextRunAt,
          nextRunAt: next,
          retryAt: null,
          retries: 0,
          ...(row.needs === "balance-low" ? { needs: null, needsValues: null, needsAt: null } : {}),
        })
        .where(eq(autoTopup.id, row.id))
      break
    }
    case "unskip": {
      if (!row.skippedRunAt || row.skippedRunAt.getTime() <= now) return condition("another-tab")
      await db
        .update(autoTopup)
        .set({ nextRunAt: row.skippedRunAt, skippedRunAt: null })
        .where(eq(autoTopup.id, row.id))
      break
    }
    case "pause":
      if (row.pausedAt) return { kind: "ok" }
      await db
        .update(autoTopup)
        .set({ pausedAt: new Date(now), pausedBy: "person", retryAt: null })
        .where(eq(autoTopup.id, row.id))
      break
    case "resume": {
      if (!row.pausedAt) return { kind: "ok" }
      if (row.pausedBy === "name-changed") return condition("name-changed", { label: "" })
      const dueDate = row.schedule.every === "tv-due" ? await dueDateFor(db, row) : row.dueDate
      const next = nextAfter({ ...row, dueDate }, Math.max(now, await lastSlot(db, row.id)))
      await db
        .update(autoTopup)
        .set({ pausedAt: null, pausedBy: null, nextRunAt: next, dueDate, skippedRunAt: null })
        .where(eq(autoTopup.id, row.id))
      break
    }
    case "confirm-name": {
      if (row.needs !== "name-changed") return { kind: "ok" }
      const [bill] = await db.select().from(savedBill).where(eq(savedBill.id, row.savedBillId))
      const newName = row.needsValues?.newName
      if (!bill || !newName) return condition("another-tab")
      await db.update(savedBill).set({ verifiedName: newName }).where(eq(savedBill.id, bill.id))
      const next = nextAfter(row, Math.max(now, await lastSlot(db, row.id)))
      await db
        .update(autoTopup)
        .set({
          pausedAt: null,
          pausedBy: null,
          needs: null,
          needsValues: null,
          needsAt: null,
          nextRunAt: next,
        })
        .where(eq(autoTopup.id, row.id))
      break
    }
    case "run-now": {
      if (row.pausedAt) return condition("another-tab")
      if (running) return condition("outcome-unknown", { label: "", id: running })
      if (row.nowAt && now - row.nowAt.getTime() < AUTO_LIMITS.runNowSpacingMs)
        return condition("another-tab")
      await db
        .update(autoTopup)
        .set({ nowAt: new Date(now) })
        .where(eq(autoTopup.id, row.id))
      const fresh = (await ownAuto(db, viewer.accountId, id)) as AutoRow
      const slot = fresh.nextRunAt ?? new Date(now)
      const out = await startRun(db, fresh, "now", slot, now)
      if (out.kind === "condition") return out
      break
    }
  }
  await notify(db, topics.account(row.accountId)).catch(() => undefined)
  return { kind: "ok" }
}

async function dueDateFor(db: Db, row: AutoRow) {
  const [bill] = await db.select().from(savedBill).where(eq(savedBill.id, row.savedBillId))
  return bill ? dueDateOf(db, bill) : null
}

/** The payment of this auto top-up still on its way (a run being sent counts), if any. */
async function runningPayment(db: Db, row: Pick<AutoRow, "id">): Promise<string | null> {
  const [live] = await db
    .select({ id: autoRun.id, paymentId: autoRun.paymentId })
    .from(autoRun)
    .where(and(eq(autoRun.autoTopupId, row.id), inArray(autoRun.state, ["queued", "sending"])))
  if (live) return live.paymentId ?? live.id
  const [open] = await db
    .select({ id: payment.id })
    .from(payment)
    .where(and(eq(payment.autoTopupId, row.id), inArray(payment.status, OPEN)))
    .limit(1)
  return open?.id ?? null
}

// ------------------------------------------------------------------ runs

/** Sets what the auto top-up needs (nothing moved), with one notice for this slot and condition. */
async function needsYou(
  db: Db,
  row: AutoRow,
  slot: Date,
  c: Condition,
  extra: Partial<typeof autoTopup.$inferInsert> = {},
) {
  await db
    .update(autoTopup)
    .set({ needs: c.id, needsValues: c.values, needsAt: new Date(), ...extra })
    .where(eq(autoTopup.id, row.id))
  const [bill] = await db.select().from(savedBill).where(eq(savedBill.id, row.savedBillId))
  await addNotice(db, row.accountId, {
    kind: "auto-needs",
    values: { label: bill?.label ?? "", condition: c.id, ...c.values },
    href: `/autopay/${row.id}`,
    dedupe: `auto-needs:${row.id}:${slot.getTime()}:${c.id}`,
  })
}

const sameLagosDay = (a: number, b: number) => lagosDate(a) === lagosDate(b)

/**
 * One run: checked off chain (name, biller, rate, the period's room, the balance), then a quote and a payment for the
 * worker to sign with the keeper key. Never a second while one is on its way (C7): the database refuses it too.
 */
async function startRun(
  db: Db,
  row: AutoRow,
  trigger: "schedule" | "retry" | "now",
  slot: Date,
  now = Date.now(),
): Promise<{ kind: "queued"; runId: string } | { kind: "waiting" } | Condition> {
  const running = await runningPayment(db, row)
  if (running) return { kind: "waiting" }
  // an account being deleted starts nothing new (acceptance/S06.md D-S06-12)
  const [deleting] = await db
    .select({ at: account.deletingAt })
    .from(account)
    .where(eq(account.id, row.accountId))
  if (deleting?.at) return { kind: "waiting" }
  if (row.endsAt.getTime() <= now) {
    await endAuto(db, row)
    return { kind: "waiting" }
  }
  const [bill] = await db.select().from(savedBill).where(eq(savedBill.id, row.savedBillId))
  const [acct] = await db
    .select({ address: account.address, recipientSalt: account.recipientSalt })
    .from(account)
    .where(eq(account.id, row.accountId))
  if (!bill || !acct) return { kind: "waiting" }
  const ask = row.ask as unknown as BillAsk
  const after = (t: number) => nextAfter(row, t)

  const priced = await price(db, ask, now)
  if ("kind" in priced) {
    const c =
      priced.kind === "condition"
        ? condition(priced.id, priced.values)
        : condition("biller-unavailable")
    // Run now answers the person on the spot and leaves the schedule alone: the date still runs at its own time
    if (trigger === "now") return c
    // the biller or the rate: an hour later, then the next day, twice in all
    const retryMs = billerRetryAt(row.retries, now)
    if (retryMs !== null) {
      const retryAt = new Date(retryMs)
      await needsYou(
        db,
        row,
        slot,
        condition("biller-unavailable", {
          biller: bill.label,
          time: new Date(retryAt).toLocaleTimeString(localeTag(), {
            hour: "2-digit",
            minute: "2-digit",
            timeZone: "Africa/Lagos",
          }),
        }),
        { retryAt, retrySlotAt: slot, retries: row.retries + 1 },
      )
    } else {
      await needsYou(db, row, slot, c, {
        retryAt: null,
        retrySlotAt: null,
        retries: 0,
        nextRunAt: after(slot.getTime()),
      })
    }
    return c
  }
  if (nameMoved(bill.verifiedName, priced.verifiedName)) {
    const c = condition("name-changed", {
      label: bill.label,
      newName: priced.verifiedName ?? "",
      savedName: bill.verifiedName ?? "",
    })
    await needsYou(db, row, slot, c, {
      pausedAt: new Date(now),
      pausedBy: "name-changed",
      retryAt: null,
    })
    return c
  }
  const usd = priced.usd
  const room = await availableOf(row.allowanceId)
  const waitFrom = capWaitFrom(
    usd,
    row.maxPerSpend,
    room ? { left: room.left, periodEndMs: Number(room.periodEnd) * 1000 } : null,
    slot.getTime(),
    now,
  )
  if (waitFrom !== null) {
    const next = after(waitFrom)
    const c = condition("cap-reached", {
      cap: formatUsd(row.capPerPeriod),
      date: next ? shortDate(next) : "",
      id: row.id,
    })
    if (trigger === "now") return c
    await needsYou(db, row, slot, c, {
      retryAt: null,
      retrySlotAt: null,
      retries: 0,
      nextRunAt: next,
    })
    return c
  }
  const balance = await balanceOf(acct.address as Hex)
  if (balance < usd) {
    const c = condition("balance-low", {
      when:
        trigger === "now" || sameLagosDay(slot.getTime(), now)
          ? t("auto.when.today")
          : shortDate(slot),
      balance: formatUsd(balance),
      total: formatUsd(usd),
      bill: bill.id,
    })
    if (trigger === "now") return c
    // tried again through the run's Lagos day; then it waits for the next date
    const retryMs = balanceRetryAt(slot.getTime(), now)
    await needsYou(
      db,
      row,
      slot,
      c,
      retryMs !== null
        ? { retryAt: new Date(retryMs), retrySlotAt: slot }
        : { retryAt: null, retrySlotAt: null, nextRunAt: after(slot.getTime()) },
    )
    return c
  }

  // a quote for this account, as the person would get one, held long enough for the worker
  const payer = {
    id: row.accountId,
    address: acct.address as Hex,
    recipientSalt: acct.recipientSalt as Hex,
  }
  const preview = await makePreview(db, ask, row.accountId, now)
  if (preview.kind !== "preview") return condition("biller-unavailable")
  let signed = await signQuote(
    db,
    preview.preview.previewId,
    payer,
    now,
    undefined,
    AUTO_LIMITS.quoteTtlMs,
  )
  if (signed.kind === "price-moved")
    signed = await signQuote(
      db,
      signed.preview.previewId,
      payer,
      now,
      undefined,
      AUTO_LIMITS.quoteTtlMs,
    )
  if (signed.kind !== "signed") return condition("biller-unavailable")
  const s = signed.quote

  const runId = newId("ar")
  const paymentId = newId("p")
  const attempt = trigger === "retry" && row.retrySlotAt ? 2 : 1
  try {
    await db.transaction(async (tx) => {
      await tx.update(quote).set({ usedAt: new Date() }).where(eq(quote.id, s.row.id))
      await tx.insert(payment).values({
        id: paymentId,
        accountId: row.accountId,
        quoteId: s.row.id,
        orderId: s.orderId,
        kind: ask.kind,
        serviceId: ask.serviceId,
        number: ask.number,
        numberLast4: ask.number.slice(-4),
        verifiedName: s.row.verifiedName,
        kobo: s.row.kobo,
        usd: s.row.usd,
        receiptSlug: newId("r").slice(2),
        autoTopupId: row.id,
      })
      await tx.insert(autoRun).values({
        id: runId,
        autoTopupId: row.id,
        accountId: row.accountId,
        slotAt: slot,
        attempt,
        trigger,
        quoteId: s.row.id,
        paymentId,
      })
      // the next date comes up; a skipped one is left out
      const next = after(slot.getTime())
      await tx
        .update(autoTopup)
        .set({
          nextRunAt:
            trigger === "retry" && row.nextRunAt && row.nextRunAt > slot ? row.nextRunAt : next,
          skippedRunAt:
            row.skippedRunAt && row.skippedRunAt.getTime() <= now ? null : row.skippedRunAt,
          retryAt: null,
          retrySlotAt: null,
          retries: 0,
          needs: null,
          needsValues: null,
          needsAt: null,
          // a TV renewal moves the due date: it is read again after this run
          ...(row.schedule.every === "tv-due" ? { dueDate: null, nextRunAt: null } : {}),
        })
        .where(eq(autoTopup.id, row.id))
    })
  } catch (e) {
    const code = String(
      (e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code,
    )
    if (code === "23505") {
      const err = e as { constraint_name?: string; cause?: { constraint_name?: string } }
      // this date already ran (Run now took it): the schedule moves past it instead of waiting on it for ever
      if (
        (err.constraint_name ?? err.cause?.constraint_name) === "auto_run_slot" &&
        trigger === "schedule"
      )
        await db
          .update(autoTopup)
          .set({ nextRunAt: after(slot.getTime()) })
          .where(eq(autoTopup.id, row.id))
      // otherwise another tick started this slot, or a run is already on its way
      return { kind: "waiting" }
    }
    throw e
  }
  await enqueue(QUEUES.relay, { kind: "auto-run", id: runId }, { singletonKey: `auto:${runId}` })
  await notify(db, topics.account(row.accountId)).catch(() => undefined)
  return { kind: "queued", runId }
}

async function endAuto(db: Db, row: AutoRow) {
  await db
    .update(autoTopup)
    .set({ state: "ended", endedAt: new Date(), nextRunAt: null, retryAt: null })
    .where(and(eq(autoTopup.id, row.id), eq(autoTopup.state, "active")))
  const [bill] = await db.select().from(savedBill).where(eq(savedBill.id, row.savedBillId))
  await addNotice(db, row.accountId, {
    kind: "auto-ended",
    values: { label: bill?.label ?? "", date: shortDate(row.endsAt) },
    href: `/autopay/${row.id}`,
    dedupe: `auto-ended:${row.id}`,
  })
}

type RunRow = {
  r: typeof autoRun.$inferSelect
  a: AutoRow
  p: typeof payment.$inferSelect
  q: typeof quote.$inferSelect
  address: string
}

async function settleRunIfHeld(db: Db, row: RunRow, txHash: Hex | null): Promise<boolean> {
  const [order] = await readOrders([row.p.orderId as Hex])
  if (!order || order.status === "none") return false
  if (order.amount !== row.p.usd || order.payer.toLowerCase() !== row.address.toLowerCase()) {
    console.error(`auto top-up order ${row.p.orderId} is on chain but not as quoted`)
    return false
  }
  await db.transaction(async (tx) => {
    await applyChain(tx, row.p.id, order.status, {
      ...(txHash ? { fundTx: txHash } : {}),
      heldAt: new Date(),
      deliverBy: new Date(order.deliverBy * 1000),
    })
    await tx
      .update(autoRun)
      .set({ state: "paid", ...(txHash ? { txHash } : {}) })
      .where(eq(autoRun.id, row.r.id))
  })
  await enqueue(QUEUES.fulfil, { paymentId: row.p.id }, { singletonKey: row.p.id })
  return true
}

/** A run that didn't go: its payment never funded, and what the auto top-up needs now. */
async function runNotPaid(db: Db, row: RunRow, c: Condition | null, error: string) {
  await db.transaction(async (tx) => {
    await movePayment(tx, row.p.id, "not_funded", { endedAt: new Date() })
    await tx
      .update(autoRun)
      .set({
        state: c ? "needs" : "failed",
        condition: c?.id ?? null,
        values: c?.values ?? null,
        error,
        endedAt: new Date(),
      })
      .where(eq(autoRun.id, row.r.id))
  })
  if (c) await needsYou(db, row.a, row.r.slotAt, c)
  await notify(db, topics.account(row.a.accountId)).catch(() => undefined)
}

/** The chain's error, as what the auto top-up needs. */
function conditionOfRefusal(
  row: RunRow,
  e: { errorName: string; args: readonly unknown[] },
): Condition {
  switch (e.errorName) {
    case "AllowanceExceeded":
    case "OverMaxPerSpend":
    case "LifetimeExceeded":
      return condition("cap-reached", {
        cap: formatUsd(row.a.capPerPeriod),
        date: "",
        id: row.a.id,
      })
    case "NotEnoughDollars":
      return condition("balance-low", {
        when: t("auto.when.today"),
        balance: formatUsd(BigInt(String(e.args[1] ?? 0))),
        total: formatUsd(row.p.usd),
        bill: row.a.savedBillId,
      })
    default:
      return condition("biller-unavailable", { biller: "" })
  }
}

/**
 * The worker: signs `PayBill` with the keeper key (its deadline the quote's `payBy`) and relays `payBillWithSig`. A
 * refusal is answered from the simulation and never mined (a keeper's refusal proves nothing the person did). Safe to
 * run again: the chain is read first.
 */
export async function autoRunWork(db: Db, runId: string, now = Date.now()): Promise<void> {
  const [row] = await db
    .select({ r: autoRun, a: autoTopup, p: payment, q: quote, address: account.address })
    .from(autoRun)
    .innerJoin(autoTopup, eq(autoTopup.id, autoRun.autoTopupId))
    .innerJoin(payment, eq(payment.id, autoRun.paymentId))
    .innerJoin(quote, eq(quote.id, autoRun.quoteId))
    .innerJoin(account, eq(account.id, autoRun.accountId))
    .where(eq(autoRun.id, runId))
  if (!row) return
  if (row.r.state !== "queued" && row.r.state !== "sending") return
  if (await settleRunIfHeld(db, row, null)) return
  if (row.a.state !== "active") return runNotPaid(db, row, null, "stopped")
  const order = storedOrder(row.q)
  if (!order || !row.q.quoteSig || order.payBy * 1000 - now < 30_000)
    return runNotPaid(db, row, null, "quote-gone")
  // paused by the operator after the run was quoted (S07): nothing is sent
  if ((await payingPaused(db)).paused) return runNotPaid(db, row, null, "paused")
  const deadline = BigInt(order.payBy)
  const proof = billProofOf([row.a.recipientHash as Hex], order.recipientHash) ?? []
  const sig = await agentKeyAccount(row.a.keyIndex).signTypedData(
    payBillTypedData({
      allowanceId: row.a.allowanceId as Hex,
      orderId: row.q.orderId as Hex,
      amount: order.amount,
      deadline,
    }),
  )
  await db.update(autoRun).set({ state: "sending" }).where(eq(autoRun.id, runId))
  try {
    const sent = await send(
      db,
      "relayer",
      {
        to: addresses.allowances,
        abi: allowancesAbi,
        functionName: "payBillWithSig",
        args: [row.a.allowanceId as Hex, order, row.q.quoteSig as Hex, proof, deadline, sig],
      },
      { purpose: "auto-run", subject: row.p.id },
    )
    if (sent.status === "mined" && (await settleRunIfHeld(db, row, sent.hash))) return
    return runNotPaid(db, row, null, "reverted")
  } catch (e) {
    if (e instanceof LaneBusy) {
      await db.update(autoRun).set({ state: "queued" }).where(eq(autoRun.id, runId))
      throw e
    }
    if (!(e instanceof Refused)) throw e
    if (await settleRunIfHeld(db, row, null)) return
    return runNotPaid(db, row, conditionOfRefusal(row, e), e.errorName)
  }
}

/** The sweep: runs whose job a restart dropped (safe to run again: the chain is read first). */
export async function requeueAutoWork(db: Db, now = Date.now()): Promise<void> {
  const before = new Date(now - 30_000)
  const runs = await db
    .select({ id: autoRun.id })
    .from(autoRun)
    .where(and(inArray(autoRun.state, ["queued", "sending"]), lt(autoRun.createdAt, before)))
  for (const r of runs)
    await enqueue(QUEUES.relay, { kind: "auto-run", id: r.id }, { singletonKey: `auto:${r.id}` })
}

/** A run's payment that finished: a delivery is told; a refund is tried once more an hour later. */
async function followRuns(db: Db, row: AutoRow, now: number) {
  const runs = await db
    .select({ r: autoRun, status: payment.status, kobo: payment.kobo, why: payment.refundReason })
    .from(autoRun)
    .innerJoin(payment, eq(payment.id, autoRun.paymentId))
    .where(and(eq(autoRun.autoTopupId, row.id), eq(autoRun.state, "paid"), isNull(autoRun.endedAt)))
  for (const { r, status, kobo, why } of runs) {
    if (!FINAL.includes(status)) continue
    await db
      .update(autoRun)
      .set({ endedAt: new Date(now) })
      .where(eq(autoRun.id, r.id))
    const [bill] = await db.select().from(savedBill).where(eq(savedBill.id, row.savedBillId))
    if (status === "delivered" || status === "delivered_after_refund") {
      await addNotice(db, row.accountId, {
        kind: "auto-delivered",
        values: { label: bill?.label ?? "", naira: formatNaira(kobo) },
        href: `/payments/${r.paymentId}`,
        dedupe: `auto-delivered:${r.id}`,
      })
    } else if (
      // retried once, an hour later, only when the biller itself said it failed (Codex #12): a refund after
      // waiting too long doesn't prove nothing arrived
      status === "refunded" &&
      why === "BillerFailed" &&
      r.attempt === 1 &&
      row.state === "active"
    ) {
      await db
        .update(autoTopup)
        .set({ retryAt: new Date(now + AUTO_LIMITS.refundRetryMs), retrySlotAt: r.slotAt })
        .where(eq(autoTopup.id, row.id))
    }
  }
}

/**
 * Every minute (worker): for each live auto top-up, follow its last run, end it at its end, read a TV due date,
 * send the heads-up from 24 h before a run (with a balance check), and start what is due.
 */
export async function autoTick(db: Db, now = Date.now()): Promise<number> {
  const rows = await db
    .select()
    .from(autoTopup)
    .where(and(eq(autoTopup.state, "active"), isNull(autoTopup.pending)))
  let started = 0
  for (const row of rows) {
    try {
      await followRuns(db, row, now)
      if (row.endsAt.getTime() <= now) {
        if (!(await runningPayment(db, row))) await endAuto(db, row)
        continue
      }
      if (row.pausedAt) continue
      let r = row
      // TV: the next due date is read again (hourly) once a renewal has gone
      if (r.schedule.every === "tv-due" && !r.nextRunAt && !(await runningPayment(db, r))) {
        if (r.needsAt && now - r.needsAt.getTime() < 3_600_000 && r.needs === "tv-due-unknown")
          continue
        const dueDate = await dueDateFor(db, r)
        const next = nextAfter({ ...r, dueDate }, now)
        await db.update(autoTopup).set({ dueDate, nextRunAt: next }).where(eq(autoTopup.id, r.id))
        if (!next) {
          await db
            .update(autoTopup)
            .set({ needs: "tv-due-unknown", needsValues: { biller: "" }, needsAt: new Date(now) })
            .where(eq(autoTopup.id, r.id))
          continue
        }
        r = { ...r, dueDate, nextRunAt: next }
      }
      // the heads-up: the day before (always for the first run), with a look at the balance
      const next = r.nextRunAt?.getTime() ?? null
      if (
        next !== null &&
        now >= next - AUTO_LIMITS.headsUpMs &&
        now < next &&
        r.headsUpFor?.getTime() !== next
      ) {
        const firstRun = !(
          await db
            .select({ id: autoRun.id })
            .from(autoRun)
            .where(eq(autoRun.autoTopupId, r.id))
            .limit(1)
        ).length
        await db
          .update(autoTopup)
          .set({ headsUpFor: new Date(next) })
          .where(eq(autoTopup.id, r.id))
        const [bill] = await db.select().from(savedBill).where(eq(savedBill.id, r.savedBillId))
        if (r.headsUp || firstRun)
          await addNotice(db, r.accountId, {
            kind: "auto-heads-up",
            values: {
              label: bill?.label ?? "",
              naira: formatNaira(r.kobo),
              when: sameLagosDay(next, now) ? t("auto.when.today") : t("auto.when.tomorrow"),
              cap: formatUsd(r.capPerPeriod),
            },
            href: `/autopay/${r.id}`,
            dedupe: `auto-heads-up:${r.id}:${next}`,
          })
        const rate = await latestRate(db)
        const [acct] = await db
          .select({ address: account.address })
          .from(account)
          .where(eq(account.id, r.accountId))
        if (rate && acct) {
          const usd = usdForKobo(r.kobo, rate.rate)
          const balance = await balanceOf(acct.address as Hex).catch(() => null)
          if (balance !== null && balance < usd)
            await needsYou(
              db,
              r,
              new Date(next),
              condition("balance-low", {
                when: sameLagosDay(next, now) ? t("auto.when.today") : t("auto.when.tomorrow"),
                balance: formatUsd(balance),
                total: formatUsd(usd),
                bill: r.savedBillId,
              }),
            )
        }
      }
      // what is due: a retry first, then the next date
      if (r.retryAt && r.retryAt.getTime() <= now) {
        const out = await startRun(
          db,
          r,
          "retry",
          r.retrySlotAt ?? r.nextRunAt ?? new Date(now),
          now,
        )
        if (out.kind === "queued") started++
      } else if (!r.retryAt && next !== null && next <= now) {
        const out = await startRun(db, r, "schedule", new Date(next), now)
        if (out.kind === "queued") started++
      }
    } catch (e) {
      console.error(`auto top-up ${row.id}`, e instanceof Error ? e.message : e)
    }
  }
  return started
}

// ------------------------------------------------------------------ views

function stateOf(row: AutoRow): AutoTopupView["state"] {
  if (row.state === "active") {
    if (row.pausedAt) return "paused"
    if (row.needs) return "needs"
  }
  return row.state
}

export async function autoView(db: Db, row: AutoRow): Promise<AutoTopupView> {
  const [bill] = await db.select().from(savedBill).where(eq(savedBill.id, row.savedBillId))
  const live = row.state === "active" || row.state === "stopping"
  const [room, rate, runs, running] = await Promise.all([
    live ? availableOf(row.allowanceId) : Promise.resolve(null),
    latestRate(db),
    db
      .select({ r: autoRun, status: payment.status, kobo: payment.kobo, usd: payment.usd })
      .from(autoRun)
      .leftJoin(payment, eq(payment.id, autoRun.paymentId))
      .where(eq(autoRun.autoTopupId, row.id))
      .orderBy(desc(autoRun.createdAt))
      .limit(20),
    runningPayment(db, row),
  ])
  const ask = row.ask as unknown as BillAsk
  const nextList =
    row.state === "active" && !row.pausedAt && row.nextRunAt
      ? [
          row.nextRunAt.getTime(),
          ...nextRuns(row.schedule, row.nextRunAt.getTime(), 2, row.dueDate),
        ]
          .filter((t, i, all) => all.indexOf(t) === i && t !== row.skippedRunAt?.getTime())
          .slice(0, 3)
      : []
  return {
    id: row.id,
    state: stateOf(row),
    pausedBy: row.pausedBy ?? null,
    pausedAt: row.pausedAt?.toISOString() ?? null,
    bill: {
      id: row.savedBillId,
      label: bill?.label ?? "",
      kind: bill?.kind ?? ask.kind,
      serviceId: ask.serviceId,
      variant: ask.variant ?? null,
      numberLast4: ask.number.slice(-4),
      verifiedName: bill?.verifiedName ?? null,
    },
    planName: row.planName,
    plan: ask.plan ?? null,
    kobo: row.kobo.toString(),
    usdEstimate: rate ? usdForKobo(row.kobo, rate.rate).toString() : null,
    schedule: row.schedule,
    headsUp: row.headsUp,
    nextRunAt: row.nextRunAt?.toISOString() ?? null,
    nextRuns: nextList.map((t) => new Date(t).toISOString()),
    skippedRunAt: row.skippedRunAt?.toISOString() ?? null,
    dueSoon:
      !!row.nextRunAt && row.headsUpFor?.getTime() === row.nextRunAt.getTime() && !row.pausedAt,
    needs: row.needs
      ? {
          id: row.needs,
          values: row.needsValues ?? {},
          at: (row.needsAt ?? row.createdAt).toISOString(),
        }
      : null,
    ceiling: row.capPerPeriod.toString(),
    spent: room ? room.spent.toString() : null,
    left: room ? room.left.toString() : null,
    periodEndsAt:
      room && room.periodEnd > 0n ? new Date(Number(room.periodEnd) * 1000).toISOString() : null,
    maxPerSpend: row.maxPerSpend.toString(),
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    chainId: row.allowanceId,
    keeper: row.keeper,
    approveTx: row.approveTx,
    revokeTx: row.revokeTx,
    stoppedAt: row.stoppedAt?.toISOString() ?? null,
    stoppedBy: row.stoppedBy ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    runningPaymentId: running,
    canRunNow:
      row.state === "active" &&
      !row.pausedAt &&
      !row.pending &&
      !running &&
      (!row.nowAt || Date.now() - row.nowAt.getTime() >= AUTO_LIMITS.runNowSpacingMs),
    dueDate: row.dueDate,
    runs: runs.map(
      ({ r, status, kobo, usd }): AutoRunView => ({
        id: r.id,
        slotAt: r.slotAt.toISOString(),
        trigger: r.trigger,
        state: r.state,
        condition: r.condition,
        values: r.values ?? null,
        paymentId: r.paymentId,
        status: status ?? null,
        kobo: kobo?.toString() ?? null,
        usd: usd?.toString() ?? null,
        createdAt: r.createdAt.toISOString(),
      }),
    ),
  }
}

/** Autopay's list: every auto top-up of the account that was ever on, live first. */
export async function autoViews(db: Db, accountId: string): Promise<AutoTopupView[]> {
  await dropStaleAutos(db, accountId)
  const rows = await db
    .select()
    .from(autoTopup)
    .where(
      and(
        eq(autoTopup.accountId, accountId),
        ne(autoTopup.state, "failed"),
        ne(autoTopup.state, "signing"),
      ),
    )
    .orderBy(desc(autoTopup.createdAt))
  const views = await Promise.all(rows.map((r) => autoView(db, r)))
  const rank = (v: AutoTopupView) =>
    v.state === "needs" ? 0 : v.state === "active" || v.state === "paused" ? 1 : 2
  return views.sort((a, b) => rank(a) - rank(b))
}

export async function autoPage(
  db: Db,
  accountId: string,
  id: string,
): Promise<AutoTopupView | null> {
  const row = await ownAuto(db, accountId, id)
  if (!row || row.state === "failed") return null
  return autoView(db, row)
}
