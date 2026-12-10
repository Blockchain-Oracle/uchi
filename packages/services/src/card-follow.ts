/**
 * Following a card purchase after the gateway's answer (acceptance/S03.md D-S03-8 as changed, Codex 6–9). The issuer
 * is read back and its events are applied to the hold on chain, each money event once:
 * - every charge (`CLEARING`) captures what is held and records the rest as owed;
 * - a reversal or an expiry releases;
 * - a refund (a separate issuer transaction, tied to its purchase when the shop sent it) pays back from the reserve;
 * - a hold the issuer declined is returned (`NotApproved`);
 * - a hold nobody settled comes back at its date.
 * Each step is a `purchase_step` row with a unique `ref` (the contract's `refUsed` too), saved before it is sent.
 */
import { addresses, cardHoldsAbi } from "@uchi/chain"
import { CARD_REFUND_WINDOW_S, UCHI_ADDRESSES } from "@uchi/config"
import { card, cardHoldEvent, type Db, purchase, purchaseStep } from "@uchi/db"
import { getTransaction, type LithicTransaction } from "@uchi/issuers"
import { and, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm"
import { type Address, erc20Abi, type Hex, keccak256, stringToHex } from "viem"
import { issuer } from "./cards.ts"
import { balanceOf, publicClient } from "./chain.ts"
import { queueCardOwed } from "./email-queue.ts"
import { Refused, send } from "./lanes.ts"
import { notify, topics } from "./notify.ts"

const UNITS_PER_CENT = 10_000n
const units = (cents: number) => BigInt(Math.round(cents)) * UNITS_PER_CENT

/** `CardHolds.ReturnReason`. */
const REASON = { Cancelled: 0, IssuerDropped: 1, NotApproved: 2, Other: 3 } as const
/** `CardHolds.Status`. */
const OPEN = 1

/** The worker takes a hold back this long after its date if nobody has. */
const RELEASE_EXPIRED_AFTER_MS = 2 * 60_000

type Hold = {
  status: number
  held: bigint
  captured: bigint
  returned: bigint
  refunded: bigint
  expiresAt: number
}

async function readHold(holdId: Hex): Promise<Hold> {
  const r = (await publicClient().readContract({
    address: addresses.cardHolds,
    abi: cardHoldsAbi,
    functionName: "holds",
    args: [holdId],
  })) as readonly [Hex, number, number, bigint, bigint, bigint, bigint, Hex, number, number]
  return {
    expiresAt: Number(r[2]),
    held: r[3],
    captured: r[4],
    returned: r[5],
    refunded: r[6],
    status: r[9],
  }
}

const refOf = (s: string): Hex => keccak256(stringToHex(`lithic:${s}`))

/**
 * What card purchases may still be refunded from the reserve: what was held and charged less what was paid back, for
 * every purchase still inside the refund window. The money loop keeps at least this in settlement.
 */
export async function cardRefundable(db: Db, now = Date.now()): Promise<bigint> {
  const [r] = await db
    .select({
      // only what CardHolds can refund: a refund stops at what was held (captured); owed was paid on top of it
      total: sql<string>`coalesce(sum(greatest(${purchase.captured} - ${purchase.refunded}, 0)), 0)`,
    })
    .from(purchase)
    .where(gt(purchase.createdAt, new Date(now - CARD_REFUND_WINDOW_S * 1000)))
  return BigInt(r?.total ?? "0")
}

/** A refund is paid from the reserve (settlement): if it holds less than the refund, the treasury tops it up first. */
async function fillReserve(db: Db, amount: bigint, purchaseId: string): Promise<void> {
  const reserve = UCHI_ADDRESSES.settlement as Address
  const has = await balanceOf(reserve)
  if (has >= amount) return
  await send(
    db,
    "treasury",
    {
      to: addresses.tusd8,
      abi: erc20Abi,
      functionName: "transfer",
      args: [reserve, amount - has],
    },
    { purpose: "reserve-fill", subject: purchaseId },
  )
}

type Step = typeof purchaseStep.$inferSelect

/** Saves a step once (by its ref) and sends it if it isn't done; a ref the contract already used counts as done. */
async function step(
  db: Db,
  purchaseId: string,
  kind: Step["kind"],
  ref: string,
  amount: bigint,
  call: (refHex: Hex) => { functionName: string; args: readonly unknown[] },
): Promise<void> {
  if (amount <= 0n && kind !== "release_expired") return
  await db.insert(purchaseStep).values({ purchaseId, kind, amount, ref }).onConflictDoNothing()
  const [row] = await db.select().from(purchaseStep).where(eq(purchaseStep.ref, ref))
  if (!row || row.doneAt) return
  const c = call(refOf(ref))
  try {
    const sent = await send(
      db,
      "cardSettler",
      { to: addresses.cardHolds, abi: cardHoldsAbi, functionName: c.functionName, args: c.args },
      { purpose: `card-${kind}`, subject: purchaseId },
    )
    await db
      .update(purchaseStep)
      .set({ tx: sent.hash, doneAt: sent.status === "mined" ? new Date() : null })
      .where(eq(purchaseStep.ref, ref))
  } catch (e) {
    if (e instanceof Refused && e.errorName === "RefAlreadyUsed") {
      await db.update(purchaseStep).set({ doneAt: new Date() }).where(eq(purchaseStep.ref, ref))
      return
    }
    throw e
  }
}

export type FollowResult = { afterMs: number | null }

/** One pass over a purchase. Returns when to look again (null: it is finished). */
export async function followPurchase(db: Db, purchaseId: string): Promise<FollowResult> {
  const [row] = await db
    .select({ p: purchase, c: card })
    .from(purchase)
    .innerJoin(card, eq(card.id, purchase.cardId))
    .where(eq(purchase.id, purchaseId))
  if (!row) return { afterMs: null }
  const { p, c } = row
  const holdId = p.holdId as Hex
  let hold = await readHold(holdId)
  const tx: LithicTransaction | null = await getTransaction(issuer(), p.issuerToken).catch(
    () => null,
  )

  // the issuer declined (our answer was late, lost, or a decline): any hold that landed goes back
  if (tx && (tx.status === "DECLINED" || tx.result !== "APPROVED")) {
    if (hold.status === OPEN && hold.held > 0n) {
      await step(db, p.id, "late_back", `${p.issuerToken}:declined`, hold.held, (ref) => ({
        functionName: "release",
        args: [holdId, hold.held, REASON.NotApproved, ref],
      }))
      hold = await readHold(holdId)
    }
    await finish(db, p, hold, { declined: true })
    return { afterMs: null }
  }

  if (tx) {
    for (const e of tx.events) {
      if (e.type === "CLEARING") {
        const charged = units(e.amount)
        hold = await readHold(holdId)
        const live = hold.status === OPEN && Date.now() / 1000 < hold.expiresAt
        const take = live ? (charged < hold.held ? charged : hold.held) : 0n
        await step(db, p.id, "capture", `${e.token}:capture`, take, (ref) => ({
          functionName: "capture",
          args: [holdId, take, ref],
        }))
        // above what is held (a tip past the margin, or a charge after the hold ran out): Uchi paid it, it is owed
        const [done] = await db
          .select()
          .from(purchaseStep)
          .where(eq(purchaseStep.ref, `${e.token}:capture`))
        const covered = done?.amount ?? take
        const over = charged - covered
        if (over > 0n && c.allowanceId) {
          await step(db, p.id, "owed", `${e.token}:owed`, over, (ref) => ({
            functionName: "recordOwed",
            args: [ref, c.allowanceId as Hex, over],
          }))
          // "you owe", once the debt is on chain (once per purchase: the email's dedupe)
          const [owedStep] = await db
            .select({ doneAt: purchaseStep.doneAt })
            .from(purchaseStep)
            .where(eq(purchaseStep.ref, `${e.token}:owed`))
          if (owedStep?.doneAt) await queueCardOwed(db, c.accountId, c.id, p.id, over)
        }
      }
      if (e.type === "AUTHORIZATION_REVERSAL" || e.type === "AUTHORIZATION_EXPIRY") {
        hold = await readHold(holdId)
        if (hold.status !== OPEN) continue
        const back =
          e.type === "AUTHORIZATION_EXPIRY"
            ? hold.held
            : units(e.amount) < hold.held
              ? units(e.amount)
              : hold.held
        const reason = e.type === "AUTHORIZATION_EXPIRY" ? REASON.IssuerDropped : REASON.Cancelled
        await step(db, p.id, "release", `${e.token}:release`, back, (ref) => ({
          functionName: "release",
          args: [holdId, back, reason, ref],
        }))
      }
    }
    // the issuer holds nothing more for it: what is still held here (the margin, the rest of a smaller charge) is back
    hold = await readHold(holdId)
    const issuerHolds = tx.amounts?.hold?.amount ?? 0
    if (tx.status !== "PENDING" && issuerHolds === 0 && hold.status === OPEN && hold.held > 0n) {
      const reason = hold.captured > 0n ? REASON.IssuerDropped : REASON.Cancelled
      const rest = hold.held
      await step(db, p.id, "release", `${tx.token}:final`, rest, (ref) => ({
        functionName: "release",
        args: [holdId, rest, reason, ref],
      }))
    }
  }

  // refunds the shop sent after charging, each tied to this purchase when it was sent
  const refunds = await db
    .select()
    .from(purchaseStep)
    .where(
      and(
        eq(purchaseStep.purchaseId, p.id),
        eq(purchaseStep.kind, "refund"),
        isNull(purchaseStep.doneAt),
      ),
    )
  for (const r of refunds) {
    const token = r.ref.replace(/^return:/, "")
    const ret = await getTransaction(issuer(), token).catch(() => null)
    if (ret?.status !== "SETTLED") continue
    hold = await readHold(holdId)
    const room = hold.captured - hold.refunded
    const amount = r.amount < room ? r.amount : room
    if (amount <= 0n) {
      await db.update(purchaseStep).set({ doneAt: new Date() }).where(eq(purchaseStep.ref, r.ref))
      continue
    }
    const refHex = refOf(r.ref)
    await fillReserve(db, amount, p.id)
    const sent = await send(
      db,
      "cardSettler",
      {
        to: addresses.cardHolds,
        abi: cardHoldsAbi,
        functionName: "refundCaptured",
        args: [holdId, amount, refHex],
      },
      { purpose: "card-refund", subject: p.id },
    ).catch((e: unknown) => {
      if (e instanceof Refused && e.errorName === "RefAlreadyUsed") return null
      throw e
    })
    await db
      .update(purchaseStep)
      .set({ amount, tx: sent?.hash ?? null, doneAt: new Date() })
      .where(eq(purchaseStep.ref, r.ref))
  }

  // nobody settled it by its date: it comes back by itself
  hold = await readHold(holdId)
  if (hold.status === OPEN && Date.now() > hold.expiresAt * 1000 + RELEASE_EXPIRED_AFTER_MS) {
    await step(db, p.id, "release_expired", `${p.issuerToken}:expired`, hold.held, () => ({
      functionName: "releaseExpired",
      args: [holdId],
    }))
    hold = await readHold(holdId)
  }

  // anyone may send an expired hold back: the indexer says who did, with which transaction
  if (hold.status !== OPEN && hold.held === 0n) await noteReclaim(db, p)

  await finish(db, p, hold, { declined: false })
  const recent = Date.now() - p.updatedAt.getTime() < 10 * 60_000
  const open = hold.status === OPEN || tx?.status === "PENDING" || refunds.length > 0
  return { afterMs: open ? (recent ? 5_000 : 60_000) : null }
}

/**
 * A hold sent back at its date by someone else (Take it back from the page, or anyone on Aevum): the indexer's
 * `HoldReclaimed` becomes the purchase's step, with its transaction, so it shows Back to you rather than Refunded.
 */
async function noteReclaim(db: Db, p: typeof purchase.$inferSelect): Promise<void> {
  const ref = `${p.issuerToken}:expired`
  const [done] = await db.select().from(purchaseStep).where(eq(purchaseStep.ref, ref))
  if (done?.doneAt && done.tx) return
  const [ev] = await db
    .select()
    .from(cardHoldEvent)
    .where(
      and(
        eq(cardHoldEvent.holdId, p.holdId.toLowerCase() as Hex),
        eq(cardHoldEvent.kind, "reclaimed"),
      ),
    )
    .limit(1)
    .catch(() => [])
  if (!ev) return
  const at = new Date(Number(ev.timestamp) * 1000)
  await db
    .insert(purchaseStep)
    .values({
      purchaseId: p.id,
      kind: "release_expired",
      amount: ev.amount,
      ref,
      tx: ev.tx,
      doneAt: at,
    })
    .onConflictDoUpdate({
      target: purchaseStep.ref,
      set: { amount: ev.amount, tx: ev.tx, doneAt: at },
    })
}

/** The purchase's amounts and status, from the chain and its steps. */
async function finish(
  db: Db,
  p: typeof purchase.$inferSelect,
  hold: Hold,
  o: { declined: boolean },
): Promise<void> {
  const steps = await db.select().from(purchaseStep).where(eq(purchaseStep.purchaseId, p.id))
  const owed = steps.filter((s) => s.kind === "owed" && s.doneAt).reduce((a, s) => a + s.amount, 0n)
  const late = steps.some((s) => s.kind === "late_back" && s.doneAt)
  // a take-back is saved before it is sent (from the page, or by the sweep): once the hold has closed with nothing
  // charged, that step says why, even before its own transaction is marked done
  const expired = steps.some((s) => s.kind === "release_expired")
  // what was owed and has been paid back: the purchase is paid
  const owedPaid = steps.some((s) => s.kind === "owed_paid" && s.doneAt)
  type Status = (typeof purchase.$inferSelect)["status"]
  let status: Status
  if (o.declined || p.status === "declined") status = late ? "late_back" : "declined"
  else if (hold.status === OPEN) status = hold.captured > 0n ? "paid_some_held" : "held"
  else if (hold.status === 0)
    status = p.status // nothing on chain (still deciding, or declined before a hold)
  else if (hold.refunded > 0n) status = "refunded"
  else if (owed > 0n) status = owedPaid ? "paid" : "owed"
  else if (hold.captured > 0n) status = "paid"
  else status = expired ? "reclaimed" : "refunded"
  const ended = hold.status !== OPEN && hold.status !== 0
  await db
    .update(purchase)
    .set({
      status,
      captured: hold.captured,
      returned: hold.returned,
      refunded: hold.refunded,
      owed,
      updatedAt: new Date(),
      ...(ended && !p.endedAt ? { endedAt: new Date() } : {}),
    })
    .where(eq(purchase.id, p.id))
  const moved =
    status !== p.status ||
    hold.captured !== p.captured ||
    hold.returned !== p.returned ||
    hold.refunded !== p.refunded ||
    owed !== p.owed
  // the account's open pages (the purchase, the card, Home) hear it on the live stream
  if (moved) await notify(db, topics.account(p.accountId))
}

/** Purchases still moving (or recently decided): each followed again by the sweep. */
export async function openPurchases(db: Db): Promise<string[]> {
  const rows = await db
    .select({ id: purchase.id })
    .from(purchase)
    .where(
      or(
        inArray(purchase.status, ["deciding", "held", "paid_some_held"]),
        // a decline whose hold may still land, for a few minutes
        and(
          eq(purchase.status, "declined"),
          sql`${purchase.holdTx} is not null`,
          sql`${purchase.updatedAt} > now() - interval '15 minutes'`,
        ),
        // a refund sent and not yet paid back
        sql`exists (select 1 from ${purchaseStep} s where s.purchase_id = ${purchase.id} and s.kind = 'refund' and s.done_at is null)`,
      ),
    )
  return rows.map((r) => r.id)
}

/** Cards left half-made or half-stopped by a crash: finish them at the issuer. */
export async function staleCards(db: Db) {
  return db
    .select({ id: card.id, state: card.state, approveTx: card.approveTx })
    .from(card)
    .where(
      and(
        inArray(card.state, ["making", "stopping"]),
        lt(card.updatedAt, new Date(Date.now() - 30_000)),
      ),
    )
}
