/**
 * What the ops console reads besides the queue and the numbers (acceptance/S07.md D-S07-7): every balance beside
 * its alarm floor, the card's mirror check (our state, the issuer's, the chain's allowance), purchases charged past
 * their hold, and the look-up. Records leave here without the bill's number, its token or a card number.
 */
import { addresses, allowancesAbi } from "@uchi/chain"
import { ALARM_FLOORS, PROVIDERS_ON, STARTER_USD, UCHI_ADDRESSES } from "@uchi/config"
import { koboFromProvider } from "@uchi/core"
import { account, alarm, attempt, card, type Db, payment, purchase, purchaseStep } from "@uchi/db"
import { getCard } from "@uchi/issuers"
import { and, desc, eq, gt, gte, inArray, isNull, lt, or } from "drizzle-orm"
import { type Address, erc20Abi, type Hex } from "viem"
import { entryPoint07Abi } from "viem/account-abstraction"
import { cardRefundable } from "./card-follow.ts"
import { issuer } from "./cards.ts"
import { balanceOf, publicClient } from "./chain.ts"
import { LANES, laneAddress } from "./lanes.ts"
import { paybeta, paybetaFloatKobo } from "./paybeta.ts"
import { vtpass } from "./vtpass.ts"

const within = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ms))])

type Plain<T> = {
  [K in keyof T]: T[K] extends bigint
    ? string
    : T[K] extends Date
      ? string
      : T[K] extends Date | null
        ? string | null
        : T[K]
}

/** A row as JSON: money as decimal strings, times as ISO. */
const plain = <T extends Record<string, unknown>>(r: T) =>
  Object.fromEntries(
    Object.entries(r).map(([k, v]) => [
      k,
      typeof v === "bigint" ? v.toString() : v instanceof Date ? v.toISOString() : v,
    ]),
  ) as Plain<T>

// ------------------------------------------------------------------ balances

export type BalanceRow = {
  key: string
  address: string | null
  /** base units: tUSD8 (6 decimals), wei, or kobo for the VTpass float */
  value: string | null
  unit: "usd" | "wei" | "kobo"
  floor: string | null
  low: boolean
}

/** Every balance the worker's alarms watch, read now, with the open alarms. */
export async function opsBalances(db: Db) {
  const client = publicClient()
  const settlement = UCHI_ADDRESSES.settlement as Address
  const treasury = UCHI_ADDRESSES.treasury as Address
  const senders = [
    ...(Object.keys(LANES) as (keyof typeof LANES)[]).map(
      (name) => [name, laneAddress(name)] as const,
    ),
    ...(["cardRelayer1", "cardRelayer2", "cardRelayer3", "cardRelayer4"] as const).map(
      (name) => [name, UCHI_ADDRESSES[name] as Address] as const,
    ),
  ]
  const [reserve, approval, pool, deposit, refundable, gas, float, wallet, alarms] =
    await Promise.all([
      within(balanceOf(settlement), 4_000),
      within(
        client.readContract({
          address: addresses.tusd8,
          abi: erc20Abi,
          functionName: "allowance",
          args: [settlement, addresses.billEscrow],
        }),
        4_000,
      ),
      within(balanceOf(treasury), 4_000),
      within(
        client.readContract({
          address: addresses.entryPoint,
          abi: entryPoint07Abi,
          functionName: "balanceOf",
          args: [addresses.paymaster],
        }),
        4_000,
      ),
      cardRefundable(db),
      Promise.all(senders.map(([, a]) => within(client.getBalance({ address: a }), 4_000))),
      within(vtpass().balance(), 6_000),
      PROVIDERS_ON.paybeta ? within(paybeta().balance(), 6_000) : Promise.resolve(null),
      db
        .select({ kind: alarm.kind, message: alarm.message, at: alarm.createdAt })
        .from(alarm)
        .where(isNull(alarm.resolvedAt))
        .orderBy(desc(alarm.createdAt))
        .limit(20),
    ])
  const raw = (float?.body as { contents?: { balance?: string | number } } | null)?.contents
    ?.balance
  const floatKobo =
    raw === undefined
      ? null
      : koboFromProvider(typeof raw === "number" ? raw : raw.replace(/,/g, ""))
  const row = (
    key: string,
    address: string | null,
    value: bigint | null,
    unit: BalanceRow["unit"],
    floor: bigint | null,
  ): BalanceRow => ({
    key,
    address,
    value: value === null ? null : value.toString(),
    unit,
    floor: floor === null ? null : floor.toString(),
    low: value !== null && floor !== null && value < floor,
  })
  const rows: BalanceRow[] = [
    row("vtpass-float", null, floatKobo, "kobo", ALARM_FLOORS.vtpassFloatKobo),
    ...(PROVIDERS_ON.paybeta
      ? [
          row(
            "paybeta-float",
            null,
            paybetaFloatKobo(wallet),
            "kobo",
            ALARM_FLOORS.paybetaFloatKobo,
          ),
        ]
      : []),
    row("reserve", settlement, reserve, "usd", ALARM_FLOORS.reserveUsd),
    row("reserve-approval", settlement, approval, "usd", ALARM_FLOORS.reserveApprovalUsd),
    row("card-refundable", null, refundable, "usd", null),
    row("starter-pool", treasury, pool, "usd", STARTER_USD * 3n),
    row("paymaster-deposit", addresses.paymaster, deposit, "wei", ALARM_FLOORS.paymasterDepositWei),
    ...senders.map(([name, address], i) =>
      row(`gas:${name}`, address, gas[i] ?? null, "wei", ALARM_FLOORS.keyGasWei),
    ),
  ]
  return {
    rows,
    alarms: alarms.map((a) => ({ ...a, at: a.at.toISOString() })),
  }
}

// ------------------------------------------------------------------ cards

const ISSUER_STATE: Record<string, string> = {
  ready: "OPEN",
  frozen: "PAUSED",
  stopped: "CLOSED",
  ended: "CLOSED",
}

/**
 * The mirror check: for every live card, what we say, what the issuer says and whether the chain's allowance is
 * active. A difference is a row to look at, never a change made here.
 */
export async function opsCards(db: Db, now = Date.now()) {
  const live = await db
    .select({
      id: card.id,
      name: card.name,
      state: card.state,
      last4: card.last4,
      issuerToken: card.issuerToken,
      allowanceId: card.allowanceId,
      opsFrozenReason: card.opsFrozenReason,
      owner: account.address,
    })
    .from(card)
    .innerJoin(account, eq(account.id, card.accountId))
    .where(inArray(card.state, ["ready", "frozen", "stopping"]))
    .orderBy(desc(card.createdAt))
    .limit(40)
  const call = issuer()
  const client = publicClient()
  const checked = await Promise.all(
    live.map(async (c) => {
      const [atIssuer, onChain] = await Promise.all([
        c.issuerToken ? within(getCard(call, c.issuerToken), 4_000) : null,
        c.allowanceId
          ? within(
              client.readContract({
                address: addresses.allowances,
                abi: allowancesAbi,
                functionName: "available",
                args: [c.allowanceId as Hex],
              }) as Promise<readonly [boolean, bigint, bigint, bigint, bigint]>,
              4_000,
            )
          : null,
      ])
      const issuerState = atIssuer?.state ?? null
      const active = onChain ? onChain[0] : null
      const differs: string[] = []
      const expected = ISSUER_STATE[c.state]
      if (issuerState && expected && issuerState !== expected) differs.push("issuer")
      if (active === false && c.state !== "stopping") differs.push("chain")
      return {
        id: c.id,
        name: c.name,
        state: c.state,
        last4: c.last4,
        owner: `${c.owner.slice(0, 6)}…${c.owner.slice(-4)}`,
        opsFrozenReason: c.opsFrozenReason,
        issuerState,
        chainActive: active,
        differs,
      }
    }),
  )
  const week = new Date(now - 7 * 24 * 3600 * 1000)
  const [owed, recent] = await Promise.all([
    db
      .select({
        id: purchase.id,
        shop: purchase.shop,
        held: purchase.held,
        captured: purchase.captured,
        owed: purchase.owed,
        status: purchase.status,
        at: purchase.createdAt,
        last4: card.last4,
      })
      .from(purchase)
      .innerJoin(card, eq(card.id, purchase.cardId))
      .where(
        and(or(eq(purchase.status, "owed"), gt(purchase.owed, 0n)), gte(purchase.createdAt, week)),
      )
      .orderBy(desc(purchase.createdAt))
      .limit(30),
    db
      .select({
        id: purchase.id,
        shop: purchase.shop,
        asked: purchase.asked,
        held: purchase.held,
        status: purchase.status,
        declineReason: purchase.declineReason,
        decidedMs: purchase.decidedMs,
        at: purchase.createdAt,
        last4: card.last4,
      })
      .from(purchase)
      .innerJoin(card, eq(card.id, purchase.cardId))
      .orderBy(desc(purchase.createdAt))
      .limit(20),
  ])
  return {
    cards: checked,
    differences: checked.filter((c) => c.differs.length).length,
    owed: owed.map(plain),
    recent: recent.map(plain),
  }
}

// ------------------------------------------------------------------ look up

/** A Lagos calendar day (YYYY-MM-DD) as its start and end. */
function lagosDay(day: string): [Date, Date] | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const start = new Date(`${day}T00:00:00+01:00`)
  if (Number.isNaN(start.getTime())) return null
  return [start, new Date(start.getTime() + 24 * 3600 * 1000)]
}

/**
 * Finds payments (by id, receipt slug, order id, a vend's request id, or the number's last four and a day) and card
 * purchases (by id, hold id, issuer token, or the card's last four and a day). At most 20 of each.
 */
export async function opsLookup(db: Db, q: string, day?: string) {
  const query = q.trim()
  if (!query) return { payments: [], purchases: [] }
  const range = day ? lagosDay(day) : null
  const four = /^\d{4}$/.test(query)
  if (four && !range) return { payments: [], purchases: [], needsDay: true as const }

  const paymentIds = four
    ? await db
        .select({ id: payment.id })
        .from(payment)
        .where(
          and(
            eq(payment.numberLast4, query),
            gte(payment.createdAt, (range as [Date, Date])[0]),
            lt(payment.createdAt, (range as [Date, Date])[1]),
          ),
        )
        .limit(20)
    : await db
        .select({ id: payment.id })
        .from(payment)
        .leftJoin(attempt, eq(attempt.paymentId, payment.id))
        .where(
          or(
            eq(payment.id, query),
            eq(payment.receiptSlug, query),
            eq(payment.orderId, query.toLowerCase()),
            eq(attempt.requestId, query),
          ),
        )
        .limit(20)
  const ids = [...new Set(paymentIds.map((p) => p.id))]
  const payments = ids.length
    ? await db
        .select({
          id: payment.id,
          status: payment.status,
          chain: payment.chain,
          kind: payment.kind,
          serviceId: payment.serviceId,
          last4: payment.numberLast4,
          verifiedName: payment.verifiedName,
          usd: payment.usd,
          kobo: payment.kobo,
          orderId: payment.orderId,
          receiptSlug: payment.receiptSlug,
          fundTx: payment.fundTx,
          releaseTx: payment.releaseTx,
          refundTx: payment.refundTx,
          reclaimTx: payment.reclaimTx,
          refundReason: payment.refundReason,
          providerReference: payment.providerReference,
          createdAt: payment.createdAt,
          heldAt: payment.heldAt,
          deliveredAt: payment.deliveredAt,
          endedAt: payment.endedAt,
          deliverBy: payment.deliverBy,
        })
        .from(payment)
        .where(inArray(payment.id, ids))
        .orderBy(desc(payment.createdAt))
    : []
  const attempts = ids.length
    ? await db
        .select({
          paymentId: attempt.paymentId,
          requestId: attempt.requestId,
          state: attempt.state,
          outcome: attempt.lastOutcome,
          requeries: attempt.requeries,
          payAnswerMs: attempt.payAnswerMs,
          dispatchedAt: attempt.dispatchedAt,
          answeredAt: attempt.answeredAt,
        })
        .from(attempt)
        .where(inArray(attempt.paymentId, ids))
        .orderBy(attempt.createdAt)
    : []

  const purchaseRows = four
    ? await db
        .select({ id: purchase.id })
        .from(purchase)
        .innerJoin(card, eq(card.id, purchase.cardId))
        .where(
          and(
            eq(card.last4, query),
            gte(purchase.createdAt, (range as [Date, Date])[0]),
            lt(purchase.createdAt, (range as [Date, Date])[1]),
          ),
        )
        .limit(20)
    : await db
        .select({ id: purchase.id })
        .from(purchase)
        .where(
          or(
            eq(purchase.id, query),
            eq(purchase.holdId, query.toLowerCase()),
            eq(purchase.issuerToken, query),
          ),
        )
        .limit(20)
  const pids = purchaseRows.map((p) => p.id)
  const purchases = pids.length
    ? await db
        .select({
          id: purchase.id,
          status: purchase.status,
          shop: purchase.shop,
          mcc: purchase.mcc,
          asked: purchase.asked,
          held: purchase.held,
          captured: purchase.captured,
          returned: purchase.returned,
          refunded: purchase.refunded,
          owed: purchase.owed,
          declineReason: purchase.declineReason,
          answer: purchase.answer,
          decidedMs: purchase.decidedMs,
          holdId: purchase.holdId,
          holdTx: purchase.holdTx,
          refusalTx: purchase.refusalTx,
          createdAt: purchase.createdAt,
          endedAt: purchase.endedAt,
          cardLast4: card.last4,
          cardName: card.name,
        })
        .from(purchase)
        .innerJoin(card, eq(card.id, purchase.cardId))
        .where(inArray(purchase.id, pids))
        .orderBy(desc(purchase.createdAt))
    : []
  const steps = pids.length
    ? await db
        .select({
          purchaseId: purchaseStep.purchaseId,
          kind: purchaseStep.kind,
          amount: purchaseStep.amount,
          tx: purchaseStep.tx,
          doneAt: purchaseStep.doneAt,
        })
        .from(purchaseStep)
        .where(inArray(purchaseStep.purchaseId, pids))
        .orderBy(purchaseStep.createdAt)
    : []
  return {
    payments: payments.map((p) => ({
      ...plain(p),
      attempts: attempts.filter((a) => a.paymentId === p.id).map(plain),
    })),
    purchases: purchases.map((u) => ({
      ...plain(u),
      steps: steps.filter((s) => s.purchaseId === u.id).map(plain),
    })),
  }
}
