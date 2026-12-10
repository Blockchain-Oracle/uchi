/**
 * The ops console (acceptance/S07.md D-S07-1…7): who operates, the switches, and every change made after a fresh
 * passkey over that one change. A change is prepared (its role checked, its target checked, a one-use challenge
 * made for the operator's own passkeys), then run once from the stored row: the request that carries the passkey's
 * answer names only the row. Money moves only as the contracts already allow (a refund to the payer, a refund after
 * delivery from the reserve); the worker sends those, as it sends every refund.
 */
import { generateAuthenticationOptions } from "@simplewebauthn/server"
import type { OpsActAnswer, OpsAsk } from "@uchi/api"
import { addresses, billEscrowAbi } from "@uchi/chain"
import {
  OPERATORS,
  OPS_ACTION_ROLE,
  OPS_STEP_UP_TTL_MS,
  type OpsRole,
  PASSKEY_TIMEOUT_MS,
  UCHI_ADDRESSES,
} from "@uchi/config"
import { formatUsd } from "@uchi/core"
import {
  account,
  attempt,
  card,
  catalogueService,
  type Db,
  opsAction,
  opsSwitch,
  payment,
  purchase,
} from "@uchi/db"
import { tMaybe } from "@uchi/i18n"
import { updateCard } from "@uchi/issuers"
import { and, desc, eq, gt, sql } from "drizzle-orm"
import { type Address, erc20Abi, type Hex, keccak256, stringToHex } from "viem"
import { passkeysOf, saveChallenge, type Viewer, verifyFresh } from "./auth.ts"
import { billerLabel } from "./bills.ts"
import { issuer, moveCard } from "./cards.ts"
import { aevumStoppedSince, balanceOf, intakePaused, publicClient } from "./chain.ts"
import { queueCardNotice } from "./email-queue.ts"
import { env } from "./env.ts"
import { refundFailedNow, requeryNow } from "./fulfil.ts"
import { enqueue, QUEUES } from "./jobs.ts"
import { LaneBusy, Refused, send } from "./lanes.ts"
import { addNotice } from "./notices.ts"

// ------------------------------------------------------------------ who operates

/** The operator's roles, or none: `watch` comes with every role. */
export function rolesOf(viewer: Pick<Viewer, "address"> | null): readonly OpsRole[] {
  if (!viewer) return []
  const roles = OPERATORS[viewer.address.toLowerCase()] ?? []
  return roles.length && !roles.includes("watch") ? ["watch", ...roles] : roles
}

export const mayDo = (roles: readonly OpsRole[], action: OpsAsk["action"]) =>
  roles.includes(OPS_ACTION_ROLE[action])

// ------------------------------------------------------------------ the switches

export type SwitchKey = "paying" | "card-purchases"
export type SwitchView = { on: boolean; reason: string | null; at: string | null }
type Switches = Record<SwitchKey, SwitchView>

const ON: SwitchView = { on: true, reason: null, at: null }
let switchCache: { at: number; value: Switches } | null = null
/** Read again at most this often by any process: a pause reaches every page and the gateway within seconds. */
const SWITCH_CACHE_MS = 3_000

/** The operator's switches; a key with no row is on. */
export async function opsSwitches(db: Db, fresh = false): Promise<Switches> {
  if (!fresh && switchCache && Date.now() - switchCache.at < SWITCH_CACHE_MS)
    return switchCache.value
  const rows = await db.select().from(opsSwitch)
  const value: Switches = { paying: ON, "card-purchases": ON }
  for (const r of rows) value[r.key] = { on: r.on, reason: r.reason, at: r.at.toISOString() }
  switchCache = { at: Date.now(), value }
  return value
}

export type PayingState = { paused: boolean; reason: string | null; onChain: boolean }

/**
 * Is paying paused: the operator's switch, or `BillEscrow`'s own intake pause (the deployer's emergency brake).
 * Only new payments read this; releases, refunds and reclaims never do.
 */
export async function payingPaused(db: Db): Promise<PayingState> {
  const [s, onChain] = await Promise.all([opsSwitches(db), intakePaused()])
  return { paused: onChain || !s.paying.on, reason: s.paying.on ? null : s.paying.reason, onChain }
}

/** What the app's band says on every page: paying paused (the switch or the contract's), card purchases paused. */
/** What the app's band says: paying or card purchases paused, and since when Aevum has made no block (ISO), if it stopped. */
export type AppPauses = { paying: boolean; cards: boolean; aevumStoppedAt: string | null }

export async function appPauses(db: Db): Promise<AppPauses> {
  const [paying, s, stopped] = await Promise.all([
    payingPaused(db),
    opsSwitches(db),
    aevumStoppedSince().catch(() => null),
  ])
  return {
    paying: paying.paused,
    cards: !s["card-purchases"].on,
    aevumStoppedAt: stopped?.toISOString() ?? null,
  }
}

// ------------------------------------------------------------------ prepare and act

/** Why a change can't be made to this target right now, or null. */
async function blocked(db: Db, ask: OpsAsk): Promise<string | null> {
  switch (ask.action) {
    case "switch":
      return null
    case "biller": {
      const [s] = await db
        .select({ id: catalogueService.serviceId })
        .from(catalogueService)
        .where(eq(catalogueService.serviceId, ask.serviceId))
      return s ? null : "no-such-biller"
    }
    case "requery": {
      const [p] = await db
        .select({ s: payment.status })
        .from(payment)
        .where(eq(payment.id, ask.paymentId))
      if (!p) return "no-such-payment"
      return ["held", "sent", "taking_longer", "unresolved"].includes(p.s) ? null : "not-on-its-way"
    }
    case "refund": {
      const p = await refundable(db, ask.paymentId)
      return p.ok ? null : p.why
    }
    case "refundDelivered": {
      const [p] = await db
        .select({ s: payment.status, chain: payment.chain, usd: payment.usd })
        .from(payment)
        .where(eq(payment.id, ask.paymentId))
      if (!p) return "no-such-payment"
      if (p.chain !== "released") return "not-released"
      if (BigInt(ask.usd) > p.usd) return "over-the-payment"
      // the reserve pays it: it must hold the amount and let the escrow pull it (upkeep keeps only card refunds)
      const reserve = UCHI_ADDRESSES.settlement as Address
      const [held, approved] = await Promise.all([
        balanceOf(reserve),
        publicClient().readContract({
          address: addresses.tusd8,
          abi: erc20Abi,
          functionName: "allowance",
          args: [reserve, addresses.billEscrow],
        }),
      ])
      return held < BigInt(ask.usd) || approved < BigInt(ask.usd) ? "reserve-short" : null
    }
    case "reread": {
      const [u] = await db
        .select({ id: purchase.id })
        .from(purchase)
        .where(eq(purchase.id, ask.purchaseId))
      return u ? null : "no-such-purchase"
    }
    case "freeze": {
      const [c] = await db
        .select({ state: card.state, ops: card.opsFrozenReason, token: card.issuerToken })
        .from(card)
        .where(eq(card.id, ask.cardId))
      if (!c?.token) return "no-such-card"
      if (ask.on) return c.state === "ready" ? null : "not-ready"
      return c.ops ? null : "not-frozen-by-ops"
    }
  }
}

/**
 * Refund now is offered only where the worker won't decide by itself: a payment left unresolved (the biller's
 * answer didn't match what was held) whose last answer was a definite failure, still held on chain.
 */
async function refundable(
  db: Db,
  paymentId: string,
): Promise<{ ok: true } | { ok: false; why: string }> {
  const [p] = await db
    .select({ s: payment.status, chain: payment.chain })
    .from(payment)
    .where(eq(payment.id, paymentId))
  if (!p) return { ok: false, why: "no-such-payment" }
  if (p.s !== "unresolved" || p.chain !== "held") return { ok: false, why: "not-unresolved" }
  const [a] = await db
    .select({ outcome: attempt.lastOutcome })
    .from(attempt)
    .where(eq(attempt.paymentId, paymentId))
    .orderBy(desc(attempt.createdAt))
    .limit(1)
  return a?.outcome === "failed" ? { ok: true } : { ok: false, why: "not-a-definite-failure" }
}

export type OpsPrepared =
  | {
      kind: "ready"
      id: string
      options: Awaited<ReturnType<typeof generateAuthenticationOptions>>
    }
  | { kind: "refused"; reason: string }

/** Checks the role and the target, then asks for the operator's own passkey over this one change. */
export async function prepareOps(
  db: Db,
  viewer: Viewer,
  ask: OpsAsk,
  reason: string,
): Promise<OpsPrepared> {
  const roles = rolesOf(viewer)
  if (!roles.length) return { kind: "refused", reason: "not-an-operator" }
  if (!mayDo(roles, ask.action)) return { kind: "refused", reason: "role" }
  const why = await blocked(db, ask)
  if (why) return { kind: "refused", reason: why }
  const keys = await passkeysOf(db, viewer.accountId)
  const options = await generateAuthenticationOptions({
    rpID: env.rpId(),
    userVerification: "required",
    timeout: PASSKEY_TIMEOUT_MS,
    allowCredentials: keys.map((k) => ({
      id: k.credentialId,
      ...(k.transports ? { transports: k.transports as never } : {}),
    })),
  })
  const challengeId = await saveChallenge(db, "sign_in", options.challenge)
  const [row] = await db
    .insert(opsAction)
    // kept without its own closing stop: it fills sentences ("Uchi froze this card: {reason}. Purchases…")
    .values({
      operatorId: viewer.accountId,
      action: ask.action,
      params: ask,
      reason: reason.trim().replace(/[\s.!?…]+$/u, ""),
      challengeId,
    })
    .returning({ id: opsAction.id })
  if (!row) throw new Error("ops action not saved")
  return { kind: "ready", id: row.id, options }
}

/**
 * Runs a prepared change after its passkey: the stored action, once. A second `act` for the same row, an expired
 * row, or a passkey that isn't this operator's is refused and changes nothing.
 */
export async function actOps(
  db: Db,
  viewer: Viewer,
  id: string,
  response: Parameters<typeof verifyFresh>[3],
): Promise<OpsActAnswer> {
  const [row] = await db
    .select()
    .from(opsAction)
    .where(and(eq(opsAction.id, id), eq(opsAction.operatorId, viewer.accountId)))
  if (!row) return { kind: "refused", reason: "not-found" }
  if (row.state !== "prepared") return { kind: "refused", reason: "used" }
  if (Date.now() - row.createdAt.getTime() > OPS_STEP_UP_TTL_MS) {
    await db.update(opsAction).set({ state: "expired" }).where(eq(opsAction.id, id))
    return { kind: "refused", reason: "expired" }
  }
  if (!(await verifyFresh(db, viewer, row.challengeId, response)))
    return { kind: "refused", reason: "passkey" }
  // the role is checked again: the list may have changed since the prepare
  const ask = row.params as OpsAsk
  if (!mayDo(rolesOf(viewer), ask.action)) return { kind: "refused", reason: "role" }
  const [claimed] = await db
    .update(opsAction)
    .set({ state: "running" as never })
    .where(and(eq(opsAction.id, id), eq(opsAction.state, "prepared")))
    .returning({ id: opsAction.id })
  if (!claimed) return { kind: "refused", reason: "used" }

  const finish = async (state: "done" | "failed", result: string, tx: string | null = null) => {
    await db
      .update(opsAction)
      .set({ state, result: { text: result }, tx, doneAt: new Date() })
      .where(eq(opsAction.id, id))
  }
  try {
    const answer = await run(db, viewer, id, ask, row.reason)
    if (answer.kind === "done") await finish("done", answer.result, answer.tx ?? null)
    if (answer.kind === "refused") await finish("failed", answer.reason)
    if (answer.kind === "queued")
      await db
        .update(opsAction)
        .set({ result: { text: answer.result } })
        .where(eq(opsAction.id, id))
    return answer
  } catch (e) {
    const message = e instanceof Error ? e.message.slice(0, 200) : "failed"
    await finish("failed", message)
    return { kind: "refused", reason: "failed" }
  }
}

async function run(
  db: Db,
  viewer: Viewer,
  id: string,
  ask: OpsAsk,
  reason: string,
): Promise<OpsActAnswer> {
  switch (ask.action) {
    case "switch": {
      await db
        .insert(opsSwitch)
        .values({
          key: ask.key,
          on: ask.on,
          reason: ask.on ? null : reason,
          byAccountId: viewer.accountId,
        })
        .onConflictDoUpdate({
          target: opsSwitch.key,
          set: {
            on: ask.on,
            reason: ask.on ? null : reason,
            byAccountId: viewer.accountId,
            at: new Date(),
          },
        })
      switchCache = null
      const what = ask.key === "paying" ? "Paying" : "Card purchases"
      return { kind: "done", result: `${what} ${ask.on ? "on again" : "paused for everyone"}` }
    }
    case "biller": {
      await db
        .update(catalogueService)
        .set({ on: ask.on, offReason: ask.on ? null : reason, updatedAt: new Date() })
        .where(eq(catalogueService.serviceId, ask.serviceId))
      return {
        kind: "done",
        result: `${billerLabel(ask.serviceId)} ${ask.on ? "on again" : "off: no new payments to it"}`,
      }
    }
    case "requery": {
      const r = await requeryNow(db, ask.paymentId)
      if (!r) return { kind: "refused", reason: "no-attempt" }
      if (r.moved)
        await enqueue(QUEUES.fulfil, { paymentId: ask.paymentId }, { singletonKey: ask.paymentId })
      return {
        kind: "done",
        result: `the biller answered: ${r.outcome}${r.moved ? " · the worker acts on it now" : ""}`,
      }
    }
    case "reread": {
      const job = await enqueue(
        QUEUES.cardFollow,
        { purchaseId: ask.purchaseId },
        { singletonKey: ask.purchaseId },
      )
      return job
        ? { kind: "done", result: "read again from the issuer" }
        : { kind: "done", result: "a read of this purchase is already queued" }
    }
    case "refund":
    case "refundDelivered": {
      await enqueue(QUEUES.ops, { id })
      return { kind: "queued", result: "sent to the worker" }
    }
    case "freeze": {
      const [c] = await db.select().from(card).where(eq(card.id, ask.cardId))
      if (!c?.issuerToken) return { kind: "refused", reason: "no-such-card" }
      await updateCard(issuer(), c.issuerToken, { state: ask.on ? "PAUSED" : "OPEN" })
      await moveCard(db, c.id, ask.on ? "frozen" : "ready")
      await db
        .update(card)
        .set({ opsFrozenReason: ask.on ? reason : null })
        .where(eq(card.id, c.id))
      await queueCardNotice(
        db,
        c.accountId,
        c.id,
        ask.on ? "frozen" : "unfrozen",
        `ops:${id}`,
        ask.on ? { by: "uchi", reason } : {},
      )
      return { kind: "done", result: ask.on ? "frozen at the issuer" : "open again" }
    }
  }
}

/** The worker's half: the money actions, sent from the refunder's lane as every refund is. */
export async function runOpsMoney(db: Db, id: string): Promise<void> {
  const [row] = await db.select().from(opsAction).where(eq(opsAction.id, id))
  if (!row || (row.state as string) !== "running") return
  const ask = row.params as OpsAsk
  const finish = async (state: "done" | "failed", result: string, tx: string | null = null) =>
    db
      .update(opsAction)
      .set({ state, result: { text: result }, tx, doneAt: new Date() })
      .where(eq(opsAction.id, id))
  if (ask.action === "refund") {
    const check = await refundable(db, ask.paymentId)
    if (!check.ok) return void (await finish("failed", check.why))
    const tx = await refundFailedNow(db, ask.paymentId)
    return void (await finish(
      tx ? "done" : "failed",
      tx ? "refunded to the payer" : "refund not sent",
      tx,
    ))
  }
  if (ask.action !== "refundDelivered") return
  const [p] = await db.select().from(payment).where(eq(payment.id, ask.paymentId))
  if (p?.chain !== "released") return void (await finish("failed", "not-released"))
  const usd = BigInt(ask.usd)
  try {
    const sent = await send(
      db,
      "refunder",
      {
        to: addresses.billEscrow,
        abi: billEscrowAbi,
        functionName: "refundDelivered",
        args: [p.orderId as Hex, usd, keccak256(stringToHex(`ops:${id}`))],
      },
      { purpose: "refund", subject: p.id },
    )
    if (sent.status !== "mined") return void (await finish("failed", "refused on chain", sent.hash))
    await addNotice(db, p.accountId, {
      kind: "payment-reversed",
      values: { biller: tMaybe(`biller.${p.serviceId}`) ?? p.serviceId, usd: formatUsd(usd) },
      href: `/payments/${p.id}`,
      dedupe: `ops-refund:${id}`,
    })
    await finish("done", `paid back ${formatUsd(usd)} from the reserve`, sent.hash)
  } catch (e) {
    if (e instanceof LaneBusy) throw e
    if (e instanceof Refused) return void (await finish("failed", e.errorName))
    throw e
  }
}

/** The audit log, newest first, with each operator's address. */
export async function opsLog(db: Db, limit = 50) {
  const rows = await db
    .select({
      id: opsAction.id,
      action: opsAction.action,
      params: opsAction.params,
      reason: opsAction.reason,
      state: opsAction.state,
      result: opsAction.result,
      tx: opsAction.tx,
      createdAt: opsAction.createdAt,
      doneAt: opsAction.doneAt,
      operator: account.address,
      /** A card action's card, by its last four digits, so the log reads "Freeze card 1263". */
      last4: card.last4,
    })
    .from(opsAction)
    .innerJoin(account, eq(account.id, opsAction.operatorId))
    .leftJoin(card, sql`${card.id} = ${opsAction.params}->>'cardId'`)
    .where(gt(opsAction.createdAt, new Date(Date.now() - 30 * 24 * 3600 * 1000)))
    .orderBy(desc(opsAction.createdAt))
    .limit(limit)
  return rows.map((r) => ({
    ...r,
    params: r.params as OpsAsk,
    result: (r.result as { text?: string } | null)?.text ?? null,
    createdAt: r.createdAt.toISOString(),
    doneAt: r.doneAt?.toISOString() ?? null,
  }))
}
