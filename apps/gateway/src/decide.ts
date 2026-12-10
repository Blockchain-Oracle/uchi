/**
 * One purchase, decided inside `CARD_DECIDE_MS` of the request's arrival: the card is ours and live, the hold is
 * signed by the card's own key and sent by a free card relayer, and the answer is "approve" only once that hold is
 * mined. A refusal on chain is a decline with its reason and numbers; no mined hold in time is `aevum-late`.
 */
import { addresses, allowancesAbi, cardHoldsAbi, holdTypedData } from "@uchi/chain"
import {
  AEVUM_CHAIN_ID,
  AEVUM_GAS_PRICE_WEI,
  CARD_DECIDE_MS,
  CARD_HOLD_LIFE_DEFAULT_S,
  CARD_HOLD_LIFE_TEST_S,
  CARD_REFUSALS_PER_DAY,
} from "@uchi/config"
import {
  type Decline,
  type DeclineReason,
  declineFromRefusal,
  heldFor,
  ISSUER_RESULT,
  shopKeyOf,
  shopKindOf,
  unitsFromCents,
} from "@uchi/core"
import { card, cardShopBlock, type Db, opsSwitch, purchase } from "@uchi/db"
import { cardKeyAccount, holdIdOf, newId, notify, topics } from "@uchi/services"
import { and, eq, notInArray, sql } from "drizzle-orm"
import {
  type Abi,
  BaseError,
  decodeErrorResult,
  encodeFunctionData,
  type Hex,
  keccak256,
  type PublicClient,
  parseEventLogs,
} from "viem"
import type { Relayers } from "./relayers.ts"

/** Enough gas for `holdWithSig` (402k measured on a fork) with room to spare. */
const HOLD_GAS = 600_000n
/** Stop polling this long before the deadline, to leave time to answer. */
const ANSWER_MARGIN_MS = 150
const POLL_MS = 100

const ERRORS = [...allowancesAbi, ...cardHoldsAbi].filter((x) => x.type === "error") as Abi

export type ApprovalRequest = {
  token: string
  status: string
  amount?: number
  amounts?: {
    cardholder?: { amount: number; currency?: string }
    hold?: { amount: number; currency?: string }
  }
  card?: { token: string; last_four?: string; memo?: string }
  merchant?: { mcc?: string; descriptor?: string; city?: string; country?: string }
}

export type Answer = { token: string; result: string }
export type Outcome = {
  answer: Answer
  /** For the log: why, and how long. Never a card number. */
  why: string
  purchaseId?: string
  holdTx?: Hex
}

const log = (msg: string, extra: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), msg, ...extra }))

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The issuer's statuses that move money out of the card: these need a hold. */
const NEEDS_HOLD = new Set(["AUTHORIZATION", "FINANCIAL_AUTHORIZATION"])

export function refusalOf(e: unknown): { errorName: string; args: readonly unknown[] } | null {
  if (!(e instanceof BaseError)) return null
  const withData = e.walk((x) => typeof (x as { data?: unknown }).data === "string") as {
    data?: Hex
  } | null
  const data = withData?.data
  if (!data || data.length < 10) return null
  try {
    const d = decodeErrorResult({ abi: ERRORS, data })
    return { errorName: d.errorName, args: d.args ?? [] }
  } catch {
    return { errorName: data.slice(0, 10), args: [] }
  }
}

export type Gateway = {
  db: Db
  client: PublicClient
  relayers: Relayers
  /** Chain time minus our clock, in seconds (refreshed while the connection is kept warm). */
  clockOffsetS: () => number
  sandbox: boolean
}

const today = () => new Date().toISOString().slice(0, 10)

/** Decides one request. Repeats of a request share its first decision (`inflight`) or read its saved answer. */
export function decide(g: Gateway, m: ApprovalRequest, arrivedAt: number): Promise<Outcome> {
  const known = inflight.get(m.token)
  if (known) return known
  const work = decideOnce(g, m, arrivedAt).finally(() => {
    // keep the answer a while for late repeats; the row has it after that (a cleanup never holds the process open)
    setTimeout(() => inflight.delete(m.token), 60_000).unref()
  })
  inflight.set(m.token, work)
  return work
}
const inflight = new Map<string, Promise<Outcome>>()

const decline = (token: string, reason: DeclineReason, why: string = reason): Outcome => ({
  answer: { token, result: ISSUER_RESULT[reason] },
  why,
})

async function decideOnce(g: Gateway, m: ApprovalRequest, arrivedAt: number): Promise<Outcome> {
  const deadline = arrivedAt + CARD_DECIDE_MS - ANSWER_MARGIN_MS
  const cardToken = m.card?.token
  if (!cardToken) return decline(m.token, "not-ours", "no card in the request")
  const [c] = await g.db.select().from(card).where(eq(card.issuerToken, cardToken)).limit(1)
  // the approval address serves the whole issuer account: only cards Uchi made are answered
  if (!c || !c.allowanceId) return decline(m.token, "not-ours", "not a Uchi card")

  // a credit or a balance check moves no money out: nothing to hold
  if (!NEEDS_HOLD.has(m.status)) {
    const ok = c.state === "ready" || c.state === "frozen"
    return ok
      ? { answer: { token: m.token, result: "APPROVED" }, why: `${m.status}: no hold needed` }
      : decline(m.token, "card-stopped", `${m.status} on a ${c.state} card`)
  }
  if (c.state === "frozen") return decline(m.token, "card-frozen")
  if (c.state !== "ready") {
    const ended = c.state === "ended" || c.endsAt.getTime() <= Date.now()
    return decline(m.token, ended ? "card-ended" : "card-stopped", `card is ${c.state}`)
  }

  // a one-purchase card answers once (the issuer's single-use card closes after it too)
  if (c.onePurchase) {
    const [used] = await g.db
      .select({ id: purchase.id })
      .from(purchase)
      .where(and(eq(purchase.cardId, c.id), notInArray(purchase.status, ["declined", "late_back"])))
      .limit(1)
    if (used) return decline(m.token, "card-used", "one-purchase card already used")
  }

  // Stop this shop (A26) and the operator's pause on card purchases (S07): two primary-key reads side by side,
  // before anything is signed or sent
  const shopName = (m.merchant?.descriptor ?? "A shop").trim().slice(0, 80)
  const [[blocked], [paused]] = await Promise.all([
    g.db
      .select({ shop: cardShopBlock.shop })
      .from(cardShopBlock)
      .where(and(eq(cardShopBlock.cardId, c.id), eq(cardShopBlock.shopKey, shopKeyOf(shopName))))
      .limit(1),
    g.db
      .select({ reason: opsSwitch.reason })
      .from(opsSwitch)
      .where(and(eq(opsSwitch.key, "card-purchases"), eq(opsSwitch.on, false)))
      .limit(1),
  ])

  const askedCents = m.amounts?.cardholder?.amount ?? m.amount ?? 0
  const issuerHoldCents = m.amounts?.hold?.amount ?? askedCents
  const mcc = m.merchant?.mcc ?? null
  // the issuer may already hold more than the shop asked (fuel, hotels): that is the price, with no margin on top
  const shopAsked = unitsFromCents(askedCents)
  const issuerHold = unitsFromCents(issuerHoldCents)
  const asked = issuerHold > shopAsked ? issuerHold : shopAsked
  // the contract holds the margin only as far as there is room; the receipt says what it held
  const held = issuerHold > shopAsked ? issuerHold : heldFor(shopAsked, mcc)
  const shopKind = shopKindOf(mcc)
  const holdId = holdIdOf("lithic", m.token)
  const nowChain = Math.floor(Date.now() / 1000) + g.clockOffsetS()
  const expiresAt = nowChain + (g.sandbox ? CARD_HOLD_LIFE_TEST_S : CARD_HOLD_LIFE_DEFAULT_S)
  const sigDeadline = BigInt(nowChain + 60)
  const id = newId("pu")

  // one row per issuer request: a second copy (another process, or after a restart) finds it and its answer
  const inserted = await g.db
    .insert(purchase)
    .values({
      id,
      cardId: c.id,
      accountId: c.accountId,
      issuerToken: m.token,
      holdId,
      shop: shopName,
      mcc,
      shopKind,
      asked,
      held,
      expiresAt: new Date(expiresAt * 1000),
    })
    .onConflictDoNothing()
    .returning({ id: purchase.id })
  if (inserted.length === 0) {
    const [prior] = await g.db
      .select()
      .from(purchase)
      .where(eq(purchase.issuerToken, m.token))
      .limit(1)
    if (prior?.answer)
      return {
        answer: { token: m.token, result: prior.answer },
        why: "repeat",
        purchaseId: prior.id,
      }
    return decline(m.token, "aevum-late", "repeat of a request still being decided elsewhere")
  }

  const finish = async (o: Outcome, set: Partial<typeof purchase.$inferInsert>) => {
    await g.db
      .update(purchase)
      .set({
        ...set,
        answer: o.answer.result,
        decidedMs: Math.round(performance.now() - arrivedAt),
        updatedAt: new Date(),
      })
      .where(eq(purchase.id, id))
    // the account's open pages hear it; not awaited, so the answer to the issuer never waits on it
    void notify(g.db, topics.account(c.accountId)).catch(() => undefined)
    return { ...o, purchaseId: id }
  }
  const declined = (d: Decline, extra: Partial<typeof purchase.$inferInsert> = {}) =>
    finish(decline(m.token, d.reason, `${d.reason} ${JSON.stringify(d.values)}`), {
      status: "declined",
      declineReason: d.reason,
      declineValues: d.values,
      endedAt: new Date(),
      ...extra,
    })

  // paused purchases and a stopped shop decline like any decline, with their row and reason; no hold is signed and
  // nothing moves
  if (paused) return declined({ reason: "card-paused", values: { why: paused.reason ?? "" } })
  if (blocked) return declined({ reason: "shop-stopped", values: { shop: blocked.shop } })

  // sign the hold with this card's key
  const key = cardKeyAccount(c.keyIndex)
  const terms = {
    allowanceId: c.allowanceId as Hex,
    holdId,
    asked,
    amount: held,
    shopKind,
    expiresAt,
    deadline: sigDeadline,
  }
  const sig = await key.signTypedData(holdTypedData(terms))
  const data = encodeFunctionData({
    abi: allowancesAbi,
    functionName: "holdWithSig",
    args: [terms.allowanceId, holdId, asked, held, shopKind, expiresAt, sigDeadline, sig],
  })

  const lane = g.relayers.take()
  if (!lane)
    return declined({ reason: "aevum-late", values: { why: "every card relayer is busy" } })
  if (!lane.nonceKnown && !(await g.relayers.resync(lane))) {
    g.relayers.untouched(lane)
    return declined({ reason: "aevum-late", values: { why: "the network didn't answer" } })
  }

  // a mined refusal is the proof of a decline; each costs gas, so a few per card per day
  const day = today()
  const refusalsToday = c.refusalsDay === day ? c.refusalsToday : 0
  const mayMineRefusal = refusalsToday < CARD_REFUSALS_PER_DAY
  const simulate = g.client
    .call({ account: lane.account.address, to: addresses.allowances, data, gas: HOLD_GAS })
    .then(() => null)
    .catch((e: unknown) => refusalOf(e) ?? { errorName: "SimulationFailed", args: [] })

  if (!mayMineRefusal) {
    const refused = await simulate
    if (refused) {
      g.relayers.untouched(lane)
      return declined(declineFromRefusal(refused.errorName, refused.args))
    }
  }

  const raw = await lane.account.signTransaction({
    to: addresses.allowances,
    data,
    nonce: lane.nonce,
    gas: HOLD_GAS,
    gasPrice: AEVUM_GAS_PRICE_WEI,
    chainId: AEVUM_CHAIN_ID,
    type: "legacy",
  })
  // the bytes are saved before they leave, so a restart can find and finish this send
  const hash = keccak256(raw)
  await g.db
    .update(purchase)
    .set({ relayer: lane.name, holdTx: hash, updatedAt: new Date() })
    .where(eq(purchase.id, id))
  try {
    await g.client.sendRawTransaction({ serializedTransaction: raw })
    lane.nonce += 1
  } catch (e) {
    const text = e instanceof Error ? e.message.toLowerCase() : ""
    if (text.includes("already known")) lane.nonce += 1
    else {
      await g.relayers.resync(lane)
      g.relayers.untouched(lane)
      log("hold send failed", { lane: lane.name, error: text.slice(0, 160) })
      return declined(
        { reason: "aevum-late", values: { why: "the network refused the send" } },
        { holdTx: null },
      )
    }
  }
  g.relayers.watch(lane, hash, raw)

  // answer from the receipt; a simulated refusal answers at once (the broadcast copy mines as the proof)
  let refused: { errorName: string; args: readonly unknown[] } | null | undefined
  void simulate.then((r) => {
    refused = r
  })
  while (performance.now() < deadline) {
    const r = await g.client.getTransactionReceipt({ hash }).catch(() => null)
    if (r?.status === "success") {
      // what the chain held: the asked amount, plus as much of the margin as there was room for
      const spent = parseEventLogs({
        abi: allowancesAbi,
        logs: r.logs,
        eventName: "AllowanceSpent",
      })
      const actual = spent[0]?.args.amount
      return finish(
        { answer: { token: m.token, result: "APPROVED" }, why: "hold mined", holdTx: hash },
        { status: "held", holdBlock: r.blockNumber, ...(actual ? { held: actual } : {}) },
      )
    }
    if (r?.status === "reverted" || refused) {
      const why = refused ?? (await simulate) ?? { errorName: "Reverted", args: [] }
      await g.db
        .update(card)
        .set({
          refusalsToday: sql`case when ${card.refusalsDay} = ${day} then ${card.refusalsToday} + 1 else 1 end`,
          refusalsDay: day,
        })
        .where(eq(card.id, c.id))
      return declined(declineFromRefusal(why.errorName, why.args), {
        holdTx: null,
        refusalTx: hash,
      })
    }
    await sleep(POLL_MS)
  }
  // no mined hold in time: declined; if it lands later, the worker sends it back (NotApproved)
  return declined({ reason: "aevum-late", values: { why: "no mined hold in time" } })
}
