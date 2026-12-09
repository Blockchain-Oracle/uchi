/**
 * The card, from the account's side (acceptance/S03.md D-S03-2, D-S03-3, D-S03-11). Getting a card is one Face ID:
 * the issuer's card is made first, paused, with the same most per purchase; then the person signs one operation
 * (the token approval and the allowance with this card's key); once it is mined the card is opened at the issuer.
 * If the operation never lands, the paused card is closed, so nothing is left half-made.
 */
import type { AssertionJSON } from "@uchi/api"
import {
  type Allowance,
  addresses,
  allowanceIdOf,
  allowancesAbi,
  challengeFromHash,
  encodePasskeySignature,
  fromBrowserAssertion,
  type RpcUserOp,
  verifyPasskeySignature,
} from "@uchi/chain"
import { CARDS_PER_ACCOUNT, type LithicEnv, PASSKEY_TIMEOUT_MS, SHOP_KINDS } from "@uchi/config"
import { type ConditionId, centsFromUnits, shopKindsBits } from "@uchi/core"
import { card, type Db, purchase, purchaseStep, userOp } from "@uchi/db"
import {
  createCard,
  detailsSession,
  type Lithic,
  lithic,
  simulateCancel,
  simulateCharge,
  simulatePurchase,
  simulateRefund,
  updateCard,
} from "@uchi/issuers"
import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm"
import { erc20Abi, type Hex, zeroAddress, zeroHash } from "viem"
import type { z } from "zod"
import { passkeysOf, type Viewer } from "./auth.ts"
import { cardKeyAddress } from "./card-keys.ts"
import { BundlerError, bundler, getUserOpReceipt, headBlock, publicClient } from "./chain.ts"
import { newId, random32 } from "./crypto.ts"
import { env, need } from "./env.ts"
import { enqueue, QUEUES } from "./jobs.ts"
import { buildOperation, dropStaleOperations } from "./pay.ts"

export const lithicEnv = () => (process.env.LITHIC_ENV ?? "sandbox") as LithicEnv
let client: Lithic | null = null
export const issuer = () => {
  client ??= lithic(need("LITHIC_API_KEY"), lithicEnv())
  return client
}

/** The three periods `Allowances` accepts, in seconds. */
export const CARD_PERIODS = { day: 86_400, week: 604_800, "30d": 2_592_000 } as const
export type CardPeriod = keyof typeof CARD_PERIODS

/** The longest a card may run. */
const MAX_CARD_DAYS = 90

export type CardTerms = {
  name: string
  cap: bigint
  most: bigint
  period: CardPeriod
  endsAt: Date
  shopKinds: number[]
  onePurchase: boolean
}

type Condition = { kind: "condition"; id: ConditionId; values: Record<string, string> }
const condition = (id: ConditionId, values: Record<string, string | number> = {}): Condition => ({
  kind: "condition",
  id,
  values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)])),
})

export type CardPrepared =
  | {
      kind: "ready"
      cardId: string
      userOpHash: string
      challenge: string
      credentialIds: string[]
      rpId: string
      expiresAt: string
    }
  | Condition

const LIVE_STATES = ["signing", "making", "ready", "frozen", "stopping"] as const

/** What the person signs: the cap per period, the most per purchase, until the end, at the kinds of shop chosen. */
function allowanceFor(viewer: Viewer, terms: CardTerms, cardKey: Hex, nowS: number): Allowance {
  const period = CARD_PERIODS[terms.period]
  const end = Math.floor(terms.endsAt.getTime() / 1000)
  // a one-purchase card spends at most its one purchase; otherwise the cap in every period until the end
  const periods = Math.max(1, Math.ceil((end - nowS) / period))
  const cap = terms.onePurchase ? terms.most : terms.cap
  return {
    account: viewer.address,
    spender: zeroAddress,
    cardKey,
    capPerPeriod: cap,
    maxPerSpend: terms.most,
    lifetimeCap: terms.onePurchase ? terms.most : cap * BigInt(periods),
    period,
    start: nowS - 5,
    end,
    billsRoot: zeroHash,
    shopKinds: BigInt(shopKindsBits(terms.shopKinds)),
    salt: BigInt(random32()),
  }
}

/** Get a card: the issuer's card (paused), then the operation the person signs. */
export async function prepareCard(db: Db, viewer: Viewer, terms: CardTerms): Promise<CardPrepared> {
  await dropStaleOperations(db, viewer.accountId)
  await dropStaleCards(db, viewer.accountId)
  const keys = await passkeysOf(db, viewer.accountId)
  if (!keys[0]) return condition("session-expired")
  const now = Date.now()
  const live = await db
    .select({ id: card.id })
    .from(card)
    .where(and(eq(card.accountId, viewer.accountId), inArray(card.state, [...LIVE_STATES])))
  if (live.length >= CARDS_PER_ACCOUNT) return condition("card-max", { count: live.length })
  const days = (terms.endsAt.getTime() - now) / 86_400_000
  if (
    terms.most <= 0n ||
    terms.cap <= 0n ||
    terms.most > terms.cap ||
    days < 1 ||
    days > MAX_CARD_DAYS + 1
  ) {
    return condition("card-terms")
  }
  if (terms.shopKinds.filter((k) => k <= SHOP_KINDS.everythingElse).length === 0)
    return condition("card-terms")

  const id = newId("card")
  const [{ n: keyIndex }] = (await db.execute(
    sql`select nextval(pg_get_serial_sequence('app.card', 'key_index'))::int as n`,
  )) as unknown as [{ n: number }]
  const cardKey = cardKeyAddress(need("CARD_KEYS_XPUB"), keyIndex)
  const nowS = Number((await publicClient().getBlock({ blockTag: "latest" })).timestamp)
  const a = allowanceFor(viewer, terms, cardKey, nowS)
  const allowanceId = allowanceIdOf(a)

  // the issuer's card first, paused: if the person never signs, it is closed and nothing is left on chain
  let made: Awaited<ReturnType<typeof createCard>>
  try {
    made = await createCard(issuer(), {
      memo: `Uchi · ${terms.name}`.slice(0, 60),
      spendLimitCents: Number(centsFromUnits(terms.most)),
      state: "PAUSED",
      tags: { card: id },
    })
  } catch (e) {
    console.error("issuer create", e instanceof Error ? e.message : e)
    return condition("issuer-down")
  }
  await db.insert(card).values({
    id,
    accountId: viewer.accountId,
    state: "signing",
    name: terms.name,
    allowanceId,
    keyIndex,
    cardKey,
    capPerPeriod: a.capPerPeriod,
    maxPerSpend: a.maxPerSpend,
    period: a.period,
    startsAt: new Date(a.start * 1000),
    endsAt: new Date(a.end * 1000),
    shopKinds: Number(a.shopKinds),
    onePurchase: terms.onePurchase,
    issuerToken: made.token,
    last4: made.last_four,
    expMonth: made.exp_month,
    expYear: made.exp_year,
  })

  // the approval covers every live card's remaining limit plus this one (an approve replaces, never adds)
  const required = (await publicClient().readContract({
    address: addresses.allowances,
    abi: allowancesAbi,
    functionName: "requiredApproval",
    args: [viewer.address],
  })) as bigint
  const key = keys[0]
  const { op, hash } = await buildOperation(
    viewer.address,
    { qx: key.qx as Hex, qy: key.qy as Hex },
    [
      {
        to: addresses.tusd8,
        abi: erc20Abi,
        functionName: "approve",
        args: [addresses.allowances, required + a.lifetimeCap],
      },
      { to: addresses.allowances, abi: allowancesAbi, functionName: "approve", args: [a] },
    ],
    null,
  )
  const stored = await storeOperation(db, viewer, hash, op, id, "card-make")
  if (stored) return stored
  return ready(id, hash, keys)
}

async function storeOperation(
  db: Db,
  viewer: Viewer,
  hash: Hex,
  op: RpcUserOp,
  cardId: string,
  purpose: "card-make" | "card-stop" | "card-limit" | "card-owed",
): Promise<Condition | null> {
  try {
    await db.insert(userOp).values({ hash, accountId: viewer.accountId, cardId, op, purpose })
    return null
  } catch (e) {
    const code = String(
      (e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code,
    )
    if (code === "23505") return condition("another-tab")
    throw e
  }
}

const ready = (cardId: string, hash: Hex, keys: { credentialId: string }[]): CardPrepared => ({
  kind: "ready",
  cardId,
  userOpHash: hash,
  challenge: challengeFromHash(hash),
  credentialIds: keys.map((k) => k.credentialId),
  rpId: env.rpId(),
  expiresAt: new Date(Date.now() + PASSKEY_TIMEOUT_MS).toISOString(),
})

/** Cards whose operation was never signed: closed at the issuer, and failed here. */
export async function dropStaleCards(db: Db, accountId?: string) {
  const cutoff = new Date(Date.now() - PASSKEY_TIMEOUT_MS * 2)
  const stale = await db
    .select({ id: card.id, issuerToken: card.issuerToken })
    .from(card)
    .where(
      and(
        eq(card.state, "signing"),
        sql`${card.createdAt} < ${cutoff}`,
        ...(accountId ? [eq(card.accountId, accountId)] : []),
      ),
    )
  for (const c of stale) await giveUpOnCard(db, c.id, c.issuerToken)
}

async function giveUpOnCard(db: Db, cardId: string, issuerToken: string | null) {
  if (issuerToken)
    await updateCard(issuer(), issuerToken, { state: "CLOSED" }).catch(() => undefined)
  await db
    .update(card)
    .set({ state: "failed", updatedAt: new Date() })
    .where(and(eq(card.id, cardId), inArray(card.state, ["signing", "making"])))
}

export type CardSubmitResult =
  | { kind: "sent"; cardId: string }
  | { kind: "refused"; reason: "signature" | "not-prepared" | "bundler" }

/** The signed operation for a card: checked off chain, sent, then followed to the card's next state. */
export async function submitCardOperation(
  db: Db,
  viewer: Viewer,
  cardId: string,
  assertion: z.infer<typeof AssertionJSON>,
): Promise<CardSubmitResult> {
  const [row] = await db
    .select()
    .from(userOp)
    .where(and(eq(userOp.cardId, cardId), eq(userOp.accountId, viewer.accountId)))
    .orderBy(desc(userOp.createdAt))
    .limit(1)
  if (!row) return { kind: "refused", reason: "not-prepared" }
  if (row.status !== "prepared") {
    return row.status === "sending" || row.status === "included"
      ? { kind: "sent", cardId }
      : { kind: "refused", reason: "not-prepared" }
  }
  const keys = await passkeysOf(db, viewer.accountId)
  const key = keys.find((k) => k.credentialId === assertion.id)
  if (!key) return { kind: "refused", reason: "signature" }
  const a = fromBrowserAssertion(assertion.response)
  const hash = row.hash as Hex
  const pub = { qx: key.qx as Hex, qy: key.qy as Hex }
  if (!verifyPasskeySignature(pub, hash, a, { origin: env.appOrigin() })) {
    return { kind: "refused", reason: "signature" }
  }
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
  if (!claimed) return { kind: "sent", cardId }
  if (row.purpose === "card-make") await moveCard(db, cardId, "making")
  if (row.purpose === "card-stop") await moveCard(db, cardId, "stopping")
  try {
    await bundler<Hex>("eth_sendUserOperation", [op, addresses.entryPoint])
  } catch (e) {
    if (e instanceof BundlerError) {
      await settleCardOperation(db, hash, { success: false, txHash: "" })
      console.error(`bundler refused card op ${hash}: ${e.message}`)
      return { kind: "refused", reason: "bundler" }
    }
    // a network failure: the sweep follows the operation
  }
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const r = await getUserOpReceipt(hash).catch(() => null)
    if (r) {
      await settleCardOperation(db, hash, { success: r.success, txHash: r.receipt.transactionHash })
      break
    }
    await new Promise((res) => setTimeout(res, 1_000))
  }
  return { kind: "sent", cardId }
}

async function moveCard(
  db: Db,
  cardId: string,
  state: (typeof card.$inferSelect)["state"],
  set = {},
) {
  await db
    .update(card)
    .set({ state, updatedAt: new Date(), ...set })
    .where(eq(card.id, cardId))
}

/** A card operation's outcome: open the card at the issuer, close it, or put the state back. */
export async function settleCardOperation(
  db: Db,
  hash: string,
  outcome: { success: boolean; txHash: string },
): Promise<void> {
  const [row] = await db
    .select({ op: userOp, c: card })
    .from(userOp)
    .innerJoin(card, eq(card.id, userOp.cardId))
    .where(eq(userOp.hash, hash))
  if (!row || row.op.status === "included" || row.op.status === "failed") return
  await db
    .update(userOp)
    .set({
      status: outcome.success ? "included" : "failed",
      success: outcome.success,
      txHash: outcome.txHash || null,
      endedAt: new Date(),
    })
    .where(eq(userOp.hash, hash))
  const c = row.c
  switch (row.op.purpose) {
    case "card-make": {
      if (!outcome.success) return giveUpOnCard(db, c.id, c.issuerToken)
      await moveCard(db, c.id, "making", { approveTx: outcome.txHash })
      await openAtIssuer(db, c.id)
      return
    }
    case "card-stop": {
      if (!outcome.success) return moveCard(db, c.id, "ready")
      await moveCard(db, c.id, "stopping", { revokeTx: outcome.txHash })
      await closeAtIssuer(db, c.id)
      return
    }
    default:
      return
  }
}

/** The allowance is mined: the card opens at the issuer (retried by the sweep until it does). */
export async function openAtIssuer(db: Db, cardId: string) {
  const [c] = await db.select().from(card).where(eq(card.id, cardId))
  if (!c?.issuerToken || c.state !== "making") return
  try {
    await updateCard(issuer(), c.issuerToken, { state: "OPEN" })
    await moveCard(db, cardId, "ready")
  } catch (e) {
    console.error("issuer open", e instanceof Error ? e.message : e)
  }
}

/** The allowance is revoked: the card closes at the issuer (final), retried by the sweep until it does. */
export async function closeAtIssuer(db: Db, cardId: string) {
  const [c] = await db.select().from(card).where(eq(card.id, cardId))
  if (!c?.issuerToken || c.state !== "stopping") return
  try {
    await updateCard(issuer(), c.issuerToken, { state: "CLOSED" })
    await moveCard(db, cardId, "stopped", { stoppedAt: new Date() })
  } catch (e) {
    console.error("issuer close", e instanceof Error ? e.message : e)
  }
}

/** Stop: one Face ID revokes the allowance; the card then closes at the issuer. */
export async function prepareStop(db: Db, viewer: Viewer, cardId: string): Promise<CardPrepared> {
  await dropStaleOperations(db, viewer.accountId)
  const [c] = await db
    .select()
    .from(card)
    .where(and(eq(card.id, cardId), eq(card.accountId, viewer.accountId)))
  const keys = await passkeysOf(db, viewer.accountId)
  if (!c || !keys[0]) return condition("card-not-live")
  if (c.state !== "ready" && c.state !== "frozen") return condition("card-not-live")
  const key = keys[0]
  const { op, hash } = await buildOperation(
    viewer.address,
    { qx: key.qx as Hex, qy: key.qy as Hex },
    [
      {
        to: addresses.allowances,
        abi: allowancesAbi,
        functionName: "revoke",
        args: [c.allowanceId as Hex],
      },
    ],
    null,
  )
  const stored = await storeOperation(db, viewer, hash, op, c.id, "card-stop")
  if (stored) return stored
  return ready(c.id, hash, keys)
}

/** Freeze or unfreeze: at the issuer only (no Face ID, nothing on chain); holds already made still finish. */
export async function setFrozen(db: Db, viewer: Viewer, cardId: string, frozen: boolean) {
  const [c] = await db
    .select()
    .from(card)
    .where(and(eq(card.id, cardId), eq(card.accountId, viewer.accountId)))
  if (!c?.issuerToken) return { kind: "missing" as const }
  if (frozen ? c.state !== "ready" : c.state !== "frozen")
    return { kind: "unchanged" as const, state: c.state }
  await updateCard(issuer(), c.issuerToken, { state: frozen ? "PAUSED" : "OPEN" })
  await moveCard(db, c.id, frozen ? "frozen" : "ready")
  return { kind: "done" as const, state: frozen ? "frozen" : "ready" }
}

/** A one-time session for the issuer's own details frames (after a fresh Face ID on the page). */
export async function cardDetails(db: Db, viewer: Viewer, cardId: string) {
  const [c] = await db
    .select()
    .from(card)
    .where(and(eq(card.id, cardId), eq(card.accountId, viewer.accountId)))
  if (!c?.issuerToken || !["ready", "frozen"].includes(c.state)) return null
  const s = await detailsSession(issuer(), c.issuerToken, env.appOrigin())
  return {
    ...s,
    base: lithicEnv() === "sandbox" ? "https://sandbox.lithic.com/v1" : "https://api.lithic.com/v1",
  }
}

// ------------------------------------------------------------------ the test network's shop

/** The Try panel's test purchases: a shop, its kind's code, and an amount in cents. */
export const TRY_PURCHASES = {
  groceries: { shop: "UCHI GROCER", mcc: "5411", cents: 25 },
  streaming: { shop: "UCHI STREAMING", mcc: "5815", cents: 10 },
  dinner: { shop: "UCHI DINER", mcc: "5812", cents: 20 },
  travel: { shop: "UCHI TAXI", mcc: "4121", cents: 15 },
} as const
export type TryPurchase = keyof typeof TRY_PURCHASES

/** Sends a test purchase through the issuer's simulator: the issuer asks our gateway as a shop's terminal would. */
export async function tryPurchase(
  db: Db,
  viewer: Viewer,
  cardId: string,
  input: { kind: TryPurchase; cents?: number },
) {
  const [c] = await db
    .select()
    .from(card)
    .where(and(eq(card.id, cardId), eq(card.accountId, viewer.accountId)))
  if (!c?.issuerToken) return { kind: "missing" as const }
  const p = TRY_PURCHASES[input.kind]
  const r = await simulatePurchase(issuer(), lithicEnv() === "sandbox", {
    cardToken: c.issuerToken,
    cents: input.cents ?? p.cents,
    shop: p.shop,
    mcc: p.mcc,
  })
  return { kind: "sent" as const, issuerToken: r.token }
}

export type ShopAction = "charge" | "charge-less" | "charge-more" | "cancel" | "refund"

/** Be the shop on a test purchase; the worker then reads the purchase back and follows it on chain. */
export async function actAsShop(db: Db, viewer: Viewer, purchaseId: string, action: ShopAction) {
  const [row] = await db
    .select({ p: purchase, c: card })
    .from(purchase)
    .innerJoin(card, eq(card.id, purchase.cardId))
    .where(and(eq(purchase.id, purchaseId), eq(purchase.accountId, viewer.accountId)))
  if (!row?.c.issuerToken) return { kind: "missing" as const }
  const sandbox = lithicEnv() === "sandbox"
  const asked = Number(centsFromUnits(row.p.asked))
  const held = Number(centsFromUnits(row.p.held))
  const call = issuer()
  switch (action) {
    case "charge":
      await simulateCharge(call, sandbox, row.p.issuerToken)
      break
    case "charge-less":
      await simulateCharge(call, sandbox, row.p.issuerToken, Math.max(1, Math.floor(asked * 0.6)))
      break
    case "charge-more":
      // a tip: inside the margin where there is one, past it otherwise (that becomes You owe)
      await simulateCharge(
        call,
        sandbox,
        row.p.issuerToken,
        held > asked ? held : asked + Math.max(1, Math.ceil(asked * 0.1)),
      )
      break
    case "cancel":
      await simulateCancel(call, sandbox, row.p.issuerToken, asked)
      break
    case "refund": {
      const captured = Number(centsFromUnits(row.p.captured))
      if (captured === 0) return { kind: "not-charged" as const }
      const r = await simulateRefund(call, sandbox, {
        cardToken: row.c.issuerToken,
        cents: captured,
        shop: row.p.shop,
      })
      // the refund is its own transaction at the issuer: it is tied to this purchase here, never guessed later
      await db
        .insert(purchaseStep)
        .values({
          purchaseId: row.p.id,
          kind: "refund",
          amount: row.p.captured,
          ref: `return:${r.token}`,
        })
        .onConflictDoNothing()
      break
    }
  }
  await enqueue(QUEUES.cardFollow, { purchaseId: row.p.id }, { singletonKey: row.p.id })
  return { kind: "done" as const }
}

/** Cards an account holds, newest first (stopped and failed ones last). */
export async function cardsOf(db: Db, accountId: string) {
  return db
    .select()
    .from(card)
    .where(and(eq(card.accountId, accountId), notInArray(card.state, ["failed"])))
    .orderBy(desc(card.createdAt))
}
