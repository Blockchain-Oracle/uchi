/**
 * What `/status`, the landing and the ops console read (acceptance/S07.md D-S07-4…6): every biller's state from its
 * real traffic, the escrow's live numbers, the card's decisions, and Aevum's pace. Locale-neutral data only; pages
 * put it into words. Cached per process for `STATUS_REVALIDATE_S`, so a busy page never hammers the database or
 * the RPC; every answer says when it was read.
 */
import {
  APP_ORIGIN,
  BILL_KINDS,
  BILLER_DOWN_AFTER,
  BILLER_HEALTH_WINDOW_MS,
  BILLER_SLOW_MS,
  BILLER_TIMEOUT_MS,
  BILLERS,
  type BillKind,
  CARD_GATEWAY_PREFIX,
  CARD_STATUS_WINDOW_MS,
  CARD_TIMING_SAMPLE,
  CHAIN_PACE_BLOCKS,
  PROVIDERS_ON,
  STATUS_REVALIDATE_S,
} from "@uchi/config"
import { attempt, catalogueService, type Db, nameCheck, payment, purchase } from "@uchi/db"
import { and, desc, eq, gte, inArray, isNotNull, lt, ne, sql } from "drizzle-orm"
import { publicClient } from "./chain.ts"
import { opsSwitches, payingPaused } from "./ops.ts"
import { viaForBiller } from "./paybeta.ts"
import { type BillsProvider, providerDown } from "./provider-health.ts"

export type BillerState = "up" | "slow" | "down" | "off" | "quiet"
export type BillerHealth = {
  serviceId: string
  kind: BillKind
  state: BillerState
  offReason: string | null
  /** Answers in the window: good and failing. */
  good: number
  failing: number
  medianMs: number | null
  lastAt: string | null
  /** The window's last answers, oldest first (true = a good answer): the strip of ticks on `/status`. */
  recent: boolean[]
}

/** How many answers the strip shows. */
const STRIP = 24

type Event = { serviceId: string; at: number; ok: boolean; ms: number | null }

/** Outcomes that say nothing about the biller: our own duplicates, ids, and our float. */
const NOT_THE_BILLER = new Set(["duplicate", "unknown_id", "id_refused", "float_empty"])
const GOOD_OUTCOMES = new Set(["delivered", "pending"])

const median = (xs: number[]): number | null => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2
    ? (s[mid] as number)
    : Math.round(((s[mid - 1] as number) + (s[mid] as number)) / 2)
}

/** The state from the window's answers, newest first (D-S07-4). */
export function stateOf(events: Event[], on: boolean): BillerState {
  if (!on) return "off"
  if (!events.length) return "quiet"
  const recent = events.slice(0, BILLER_DOWN_AFTER)
  if (recent.length >= BILLER_DOWN_AFTER && recent.every((e) => !e.ok)) return "down"
  const goodMs = events.filter((e) => e.ok && e.ms !== null).map((e) => e.ms as number)
  const slow = (median(goodMs) ?? 0) > BILLER_SLOW_MS
  return slow || events.some((e) => !e.ok) ? "slow" : "up"
}

async function billerEvents(db: Db, now: number): Promise<Event[]> {
  const since = new Date(now - BILLER_HEALTH_WINDOW_MS)
  const [checks, vends] = await Promise.all([
    db
      .select({
        serviceId: nameCheck.serviceId,
        at: nameCheck.checkedAt,
        result: nameCheck.result,
        ms: nameCheck.ms,
      })
      .from(nameCheck)
      .where(gte(nameCheck.checkedAt, since)),
    db
      .select({
        serviceId: payment.serviceId,
        dispatchedAt: attempt.dispatchedAt,
        answeredAt: attempt.answeredAt,
        outcome: attempt.lastOutcome,
        ms: attempt.payAnswerMs,
      })
      .from(attempt)
      .innerJoin(payment, eq(payment.id, attempt.paymentId))
      .where(and(isNotNull(attempt.dispatchedAt), gte(attempt.dispatchedAt, since))),
  ])
  const events: Event[] = []
  for (const c of checks) {
    const kind = (c.result as { kind?: string }).kind
    events.push({
      serviceId: c.serviceId,
      at: c.at.getTime(),
      ok: kind !== "unavailable" && kind !== "provider-down",
      ms: c.ms,
    })
  }
  for (const v of vends) {
    const at = (v.dispatchedAt as Date).getTime()
    if (!v.outcome) {
      // still waiting: a timeout once it's past the wait, otherwise in flight and not counted yet
      if (now - at > BILLER_TIMEOUT_MS)
        events.push({ serviceId: v.serviceId, at, ok: false, ms: null })
      continue
    }
    if (NOT_THE_BILLER.has(v.outcome)) continue
    events.push({ serviceId: v.serviceId, at, ok: GOOD_OUTCOMES.has(v.outcome), ms: v.ms })
  }
  return events.sort((a, b) => b.at - a.at)
}

export async function billerHealth(db: Db, now = Date.now()): Promise<BillerHealth[]> {
  const [events, services] = await Promise.all([
    billerEvents(db, now),
    db
      .select({
        id: catalogueService.serviceId,
        on: catalogueService.on,
        offReason: catalogueService.offReason,
      })
      .from(catalogueService),
  ])
  const switches = new Map(services.map((s) => [s.id, s]))
  const out: BillerHealth[] = []
  for (const kind of BILL_KINDS)
    for (const serviceId of BILLERS[kind] as readonly string[]) {
      const own = events.filter((e) => e.serviceId === serviceId)
      const s = switches.get(serviceId)
      out.push({
        serviceId,
        kind,
        state: stateOf(own, s?.on ?? true),
        offReason: s && !s.on ? s.offReason : null,
        good: own.filter((e) => e.ok).length,
        failing: own.filter((e) => !e.ok).length,
        medianMs: median(own.filter((e) => e.ok && e.ms !== null).map((e) => e.ms as number)),
        lastAt: own[0] ? new Date(own[0].at).toISOString() : null,
        recent: own
          .slice(0, STRIP)
          .map((e) => e.ok)
          .reverse(),
      })
    }
  return out
}

/** Midnight in Lagos (UTC+1, no summer time) for the day `now` falls on. */
const lagosMidnight = (now: number) => {
  const d = new Date(now + 3_600_000)
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - 3_600_000)
}

export type EscrowNumbers = {
  heldNowUsd: string
  heldNow: number
  deliveredToday: number
  backToday: number
  medianDeliverS: number | null
}

/** The escrow today: what it holds now, what arrived today and what came back, and how long arriving took. */
export async function escrowNumbers(db: Db, now = Date.now()): Promise<EscrowNumbers> {
  const midnight = lagosMidnight(now)
  const [[held], [delivered], [back]] = await Promise.all([
    db
      .select({
        usd: sql<string>`coalesce(sum(${payment.usd}), 0)::text`,
        n: sql<number>`count(*)::int`,
      })
      .from(payment)
      .where(eq(payment.chain, "held")),
    db
      .select({
        n: sql<number>`count(*)::int`,
        median: sql<
          number | null
        >`percentile_cont(0.5) within group (order by extract(epoch from (${payment.deliveredAt} - ${payment.heldAt})))`,
      })
      .from(payment)
      .where(and(gte(payment.deliveredAt, midnight), isNotNull(payment.heldAt))),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(payment)
      .where(
        and(inArray(payment.status, ["refunded", "reclaimed"]), gte(payment.endedAt, midnight)),
      ),
  ])
  return {
    heldNowUsd: held?.usd ?? "0",
    heldNow: held?.n ?? 0,
    deliveredToday: delivered?.n ?? 0,
    backToday: back?.n ?? 0,
    medianDeliverS:
      delivered?.median === null || delivered?.median === undefined
        ? null
        : Math.round(Number(delivered.median)),
  }
}

export type CardTiming = {
  /** Approved purchases measured, and since when. */
  count: number
  since: string | null
  medianMs: number | null
  worstMs: number | null
}

/** The card's time to approve: the last `CARD_TIMING_SAMPLE` approved purchases, from arrival to answer. */
export async function cardTiming(db: Db): Promise<CardTiming> {
  const rows = await db
    .select({ ms: purchase.decidedMs, at: purchase.createdAt })
    .from(purchase)
    .where(and(eq(purchase.answer, "APPROVED"), isNotNull(purchase.decidedMs)))
    .orderBy(desc(purchase.createdAt))
    .limit(CARD_TIMING_SAMPLE)
  const ms = rows.map((r) => r.ms as number)
  return {
    count: rows.length,
    since: rows.at(-1)?.at.toISOString() ?? null,
    medianMs: median(ms),
    worstMs: ms.length ? Math.max(...ms) : null,
  }
}

export type CardHour = {
  approved: number
  declined: Record<string, number>
  medianMs: number | null
  worstMs: number | null
}

/** The last hour's purchases: approved, declined by reason, and the approved ones' time to answer. */
export async function cardHour(db: Db, now = Date.now()): Promise<CardHour> {
  const rows = await db
    .select({ answer: purchase.answer, reason: purchase.declineReason, ms: purchase.decidedMs })
    .from(purchase)
    .where(
      and(
        gte(purchase.createdAt, new Date(now - CARD_STATUS_WINDOW_MS)),
        isNotNull(purchase.answer),
      ),
    )
  const approved = rows.filter((r) => r.answer === "APPROVED")
  const declined: Record<string, number> = {}
  for (const r of rows)
    if (r.answer !== "APPROVED")
      declined[r.reason ?? "other"] = (declined[r.reason ?? "other"] ?? 0) + 1
  const ms = approved.flatMap((r) => (r.ms === null ? [] : [r.ms]))
  return {
    approved: approved.length,
    declined,
    medianMs: median(ms),
    worstMs: ms.length ? Math.max(...ms) : null,
  }
}

export type GatewayHealth = {
  answering: boolean
  ready: boolean
  lanesFree: number
  commit: string | null
}

/** The card gateway as the issuer reaches it: alive, holding its secret, and with a relayer free to send a hold. */
export async function gatewayHealth(): Promise<GatewayHealth> {
  const r = await fetch(`${APP_ORIGIN}${CARD_GATEWAY_PREFIX}/health`, {
    signal: AbortSignal.timeout(2_000),
  })
    .then((x) =>
      x.ok
        ? (x.json() as Promise<{ ok?: boolean; secret?: boolean; lanes?: number; commit?: string }>)
        : null,
    )
    .catch(() => null)
  const lanes = r?.lanes ?? 0
  return {
    answering: !!r?.ok,
    ready: !!r?.ok && !!r.secret && lanes > 0,
    lanesFree: lanes,
    commit: r?.commit ?? null,
  }
}

export type ChainPace = { meanGapMs: number | null; headAgeMs: number | null; head: string | null }

/** Aevum as our RPC shows it: the mean gap over the last blocks, and how old the newest block it serves is. */
export async function chainPace(now = Date.now()): Promise<ChainPace> {
  try {
    const client = publicClient()
    const head = await client.getBlock({ blockTag: "latest" })
    const back = await client.getBlock({ blockNumber: head.number - BigInt(CHAIN_PACE_BLOCKS) })
    return {
      meanGapMs: Math.round((Number(head.timestamp - back.timestamp) * 1000) / CHAIN_PACE_BLOCKS),
      headAgeMs: Math.max(0, now - Number(head.timestamp) * 1000),
      head: head.number.toString(),
    }
  } catch {
    return { meanGapMs: null, headAgeMs: null, head: null }
  }
}

export type StatusSnapshot = {
  readAt: string
  paying: { paused: boolean; reason: string | null; onChain: boolean }
  cardPurchases: { paused: boolean; reason: string | null }
  /**
   * Bills providers whose own system is failing (VTpass's 083 for every biller; Paybeta's 5xx), since when. Only the
   * billers each one sells go down: Paybeta's electricity and airtime go on while VTpass fails, and the other way.
   */
  providers: { name: BillsProvider; since: string }[]
  /** Paybeta sells some of the bills (so one provider failing leaves the others up). */
  secondProvider: boolean
  billers: BillerHealth[]
  escrow: EscrowNumbers
  card: { hour: CardHour; timing: CardTiming; gateway: GatewayHealth }
  chain: ChainPace
}

let snapshotCache: { at: number; value: Promise<StatusSnapshot> } | null = null

/** Everything `/status` shows, read at most every `STATUS_REVALIDATE_S` per process. */
export function statusSnapshot(db: Db, now = Date.now()): Promise<StatusSnapshot> {
  if (snapshotCache && now - snapshotCache.at < STATUS_REVALIDATE_S * 1000)
    return snapshotCache.value
  const value = (async (): Promise<StatusSnapshot> => {
    const [paying, switches, billers, escrow, hour, timing, gateway, chain, down] =
      await Promise.all([
        payingPaused(db).catch(() => ({ paused: false, reason: null, onChain: false })),
        opsSwitches(db, true),
        billerHealth(db, now),
        escrowNumbers(db, now),
        cardHour(db, now),
        cardTiming(db),
        gatewayHealth(),
        chainPace(now),
        Promise.all(
          (["VTpass", "Paybeta"] as const).map(async (name) => {
            const d = await providerDown(db, name).catch(() => null)
            return d ? { name, since: d.since.toISOString() } : null
          }),
        ),
      ])
    const cp = switches["card-purchases"]
    const failing = down.filter((d) => d !== null)
    const sellerDown = (id: string) => {
      const via = viaForBiller(id)
      return failing.some((d) => (d.name === "VTpass" ? via === "vtpass" : via === "paybeta"))
    }
    return {
      readAt: new Date(now).toISOString(),
      paying,
      cardPurchases: { paused: !cp.on, reason: cp.reason },
      providers: failing,
      secondProvider: PROVIDERS_ON.paybeta,
      // while a provider itself fails, every biller it sells is down, whatever its last answers were
      billers: billers.map((b) =>
        b.state !== "off" && sellerDown(b.serviceId) ? { ...b, state: "down" as const } : b,
      ),
      escrow,
      card: { hour, timing, gateway },
      chain,
    }
  })()
  snapshotCache = { at: now, value }
  // a failed read isn't kept: the next page asks again
  value.catch(() => {
    if (snapshotCache?.value === value) snapshotCache = null
  })
  return value
}

// ------------------------------------------------------------------ the ops console's reads

/** Payments on the queue: still on their way after the wait, left unresolved, reversed, or delivered after a refund. */
export async function opsQueue(db: Db, now = Date.now(), lateMs = 10 * 60_000) {
  const cols = {
    id: payment.id,
    status: payment.status,
    chain: payment.chain,
    serviceId: payment.serviceId,
    last4: payment.numberLast4,
    usd: payment.usd,
    kobo: payment.kobo,
    heldAt: payment.heldAt,
    deliveredAt: payment.deliveredAt,
    unresolved: payment.unresolved,
    refundReason: payment.refundReason,
    receiptSlug: payment.receiptSlug,
  }
  const week = new Date(now - 7 * 24 * 3600 * 1000)
  const [late, unresolved, reversed, afterRefund] = await Promise.all([
    db
      .select(cols)
      .from(payment)
      .where(
        and(
          inArray(payment.status, ["held", "sent", "taking_longer"]),
          lt(payment.heldAt, new Date(now - lateMs)),
        ),
      )
      .orderBy(payment.heldAt)
      .limit(50),
    db
      .select(cols)
      .from(payment)
      .where(eq(payment.status, "unresolved"))
      .orderBy(desc(payment.updatedAt))
      .limit(50),
    db
      .select(cols)
      .from(payment)
      .where(
        and(
          isNotNull(payment.deliveredAt),
          inArray(payment.status, ["refunded", "reclaimed"]),
          gte(payment.updatedAt, week),
        ),
      )
      .limit(50),
    db
      .select(cols)
      .from(payment)
      .where(and(eq(payment.status, "delivered_after_refund"), gte(payment.updatedAt, week)))
      .limit(50),
  ])
  const ids = [...late, ...unresolved].map((p) => p.id)
  const outcomes = ids.length
    ? await db
        .selectDistinctOn([attempt.paymentId], {
          paymentId: attempt.paymentId,
          outcome: attempt.lastOutcome,
        })
        .from(attempt)
        .where(inArray(attempt.paymentId, ids))
        .orderBy(attempt.paymentId, desc(attempt.createdAt))
    : []
  const last = new Map(outcomes.map((o) => [o.paymentId, o.outcome]))
  const dto = (p: (typeof late)[number]) => ({
    ...p,
    usd: p.usd.toString(),
    kobo: p.kobo.toString(),
    heldAt: p.heldAt?.toISOString() ?? null,
    deliveredAt: p.deliveredAt?.toISOString() ?? null,
    lastOutcome: last.get(p.id) ?? null,
  })
  return {
    late: late.map(dto),
    unresolved: unresolved.map(dto),
    reversed: reversed.map(dto),
    afterRefund: afterRefund.map(dto),
  }
}

/** Today's numbers (Lagos day): payments, delivered share, median time, and refunds by reason. */
export async function opsNumbers(db: Db, now = Date.now()) {
  const midnight = lagosMidnight(now)
  const [[all], byReason, escrow] = await Promise.all([
    db
      .select({
        n: sql<number>`count(*)::int`,
        delivered: sql<number>`count(*) filter (where ${payment.status} in ('delivered','delivered_after_refund'))::int`,
        back: sql<number>`count(*) filter (where ${payment.status} in ('refunded','reclaimed'))::int`,
      })
      .from(payment)
      .where(
        and(
          gte(payment.createdAt, midnight),
          ne(payment.status, "signing"),
          ne(payment.status, "not_funded"),
        ),
      ),
    db
      .select({
        reason: payment.refundReason,
        status: payment.status,
        n: sql<number>`count(*)::int`,
      })
      .from(payment)
      .where(
        and(gte(payment.endedAt, midnight), inArray(payment.status, ["refunded", "reclaimed"])),
      )
      .groupBy(payment.refundReason, payment.status),
    escrowNumbers(db, now),
  ])
  const ended = (all?.delivered ?? 0) + (all?.back ?? 0)
  return {
    payments: all?.n ?? 0,
    delivered: all?.delivered ?? 0,
    deliveredPct: ended ? Math.round(((all?.delivered ?? 0) * 100) / ended) : null,
    medianDeliverS: escrow.medianDeliverS,
    back: byReason.map((r) => ({
      reason: r.status === "reclaimed" ? "deadline" : (r.reason ?? "other"),
      n: r.n,
    })),
  }
}
