/**
 * The card, from the account's side (acceptance/S03.md D-S03-2, D-S03-3, D-S03-11). Getting a card is one Face ID:
 * the issuer's card is made first, paused, with the same most per purchase; then the person signs one operation
 * (the token approval and the allowance with this card's key); once it is mined the card is opened at the issuer.
 * If the operation never lands, the paused card is closed, so nothing is left half-made.
 */
import type { AssertionJSON, CardView, PurchaseView } from "@uchi/api"
import {
  type Allowance,
  addresses,
  allowanceIdOf,
  allowancesAbi,
  cardHoldsAbi,
  challengeFromHash,
  encodePasskeySignature,
  fromBrowserAssertion,
  type RpcUserOp,
  verifyPasskeySignature,
} from "@uchi/chain"
import {
  CARD_TRY_PURCHASES,
  CARDS_PER_ACCOUNT,
  type LithicEnv,
  PASSKEY_TIMEOUT_MS,
  SHOP_KINDS,
} from "@uchi/config"
import { type ConditionId, centsFromUnits, formatUsd, shopKindsBits, withMargin } from "@uchi/core"
import {
  card,
  cardLimit,
  cardShare,
  type Db,
  oauthGrant,
  purchase,
  purchaseStep,
  userOp,
} from "@uchi/db"
import {
  createCard,
  detailsSession,
  getTransaction,
  type Lithic,
  lithic,
  simulateCancel,
  simulateCharge,
  simulatePurchase,
  simulateRefund,
  updateCard,
} from "@uchi/issuers"
import { and, desc, eq, inArray, isNotNull, lt, lte, notInArray, sql } from "drizzle-orm"
import { erc20Abi, type Hex, zeroAddress, zeroHash } from "viem"
import type { z } from "zod"
import { passkeysOf, type Viewer } from "./auth.ts"
import { cardKeyAddress } from "./card-keys.ts"
import {
  aevumStoppedSince,
  BundlerError,
  bundler,
  getUserOpReceipt,
  headBlock,
  publicClient,
} from "./chain.ts"
import { newId, random32 } from "./crypto.ts"
import { queueCardNotice } from "./email-queue.ts"
import { env, need } from "./env.ts"
import { enqueue, QUEUES } from "./jobs.ts"
import { notify, topics } from "./notify.ts"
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

/**
 * An AI app's own card spends under that app's allowance: its limit and Stop live there (Codex #10). Changing it here
 * would replace the app's whole allowance with a card's, so the card's own page sends the person there.
 */
async function agentsCard(db: Db, c: { agentGrantId: string | null }): Promise<Condition | null> {
  if (!c.agentGrantId) return null
  const [g] = await db
    .select({ appName: oauthGrant.appName })
    .from(oauthGrant)
    .where(eq(oauthGrant.id, c.agentGrantId))
  return condition("card-is-agents", { app: g?.appName ?? "AI app", grant: c.agentGrantId })
}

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
  const periods = Math.max(1, Math.ceil((end - nowS) / period))
  // a one-purchase card: its one purchase, with room for a tip's margin on top
  const one = withMargin(terms.most)
  // money that comes back (a cancel, a margin not charged) returns to its period but never to the lifetime total,
  // which is what the account approved: one period more leaves room for it
  return {
    account: viewer.address,
    spender: zeroAddress,
    cardKey,
    capPerPeriod: terms.onePurchase ? one : terms.cap,
    maxPerSpend: terms.most,
    lifetimeCap: terms.onePurchase ? one : terms.cap * BigInt(periods + 1),
    period,
    start: nowS - 5,
    end,
    billsRoot: zeroHash,
    shopKinds: BigInt(shopKindsBits(terms.shopKinds)),
    salt: BigInt(random32()),
  }
}

/** Amounts and kinds a limit can have: something to spend, the most per purchase within the limit, a kind on. */
function termsOk(terms: Pick<CardTerms, "cap" | "most" | "shopKinds">) {
  return (
    terms.most > 0n &&
    terms.cap > 0n &&
    terms.most <= terms.cap &&
    terms.shopKinds.some((k) => k <= SHOP_KINDS.everythingElse)
  )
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
  if (live.length >= CARDS_PER_ACCOUNT) return condition("card-max", { n: live.length })
  const days = (terms.endsAt.getTime() - now) / 86_400_000
  if (!termsOk(terms) || days < 1 || days > MAX_CARD_DAYS + 1) return condition("card-terms")
  if (await aevumStoppedSince()) return condition("aevum-stopped")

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
      state: "PAUSED",
      // the issuer closes a single-use card after its first approval, as the gateway answers it only once
      single: terms.onePurchase,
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
        lt(card.createdAt, cutoff),
        ...(accountId ? [eq(card.accountId, accountId)] : []),
      ),
    )
  for (const c of stale) await giveUpOnCard(db, c.id, c.issuerToken)
}

export async function giveUpOnCard(db: Db, cardId: string, issuerToken: string | null) {
  if (issuerToken)
    await updateCard(issuer(), issuerToken, { state: "CLOSED" }).catch(() => undefined)
  await db
    .update(card)
    .set({ state: "failed", updatedAt: new Date() })
    .where(and(eq(card.id, cardId), inArray(card.state, ["signing", "making"])))
}

/** Face ID was closed: the waiting operation is dropped, and a card still being made is closed at the issuer. */
export async function cancelCardOperation(
  db: Db,
  viewer: Viewer,
  cardId: string,
): Promise<boolean> {
  const dropped = await db
    .update(userOp)
    .set({ status: "abandoned", endedAt: new Date() })
    .where(
      and(
        eq(userOp.cardId, cardId),
        eq(userOp.accountId, viewer.accountId),
        eq(userOp.status, "prepared"),
      ),
    )
    .returning({ purpose: userOp.purpose })
  if (dropped.length === 0) return false
  if (dropped.some((d) => d.purpose === "card-make")) {
    const [c] = await db
      .select({ id: card.id, issuerToken: card.issuerToken })
      .from(card)
      .where(and(eq(card.id, cardId), eq(card.state, "signing")))
    if (c) await giveUpOnCard(db, c.id, c.issuerToken)
  }
  return true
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

export async function moveCard(
  db: Db,
  cardId: string,
  state: (typeof card.$inferSelect)["state"],
  set = {},
) {
  const [moved] = await db
    .update(card)
    .set({ state, updatedAt: new Date(), ...set })
    .where(eq(card.id, cardId))
    .returning({ accountId: card.accountId })
  // the account's open pages hear it on the live stream
  if (moved) await notify(db, topics.account(moved.accountId))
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
  try {
    await applyCardOperation(db, hash, row, outcome)
  } finally {
    // limits, what is owed and the card's state: the account's open pages hear it on the live stream
    await notify(db, topics.account(row.c.accountId)).catch(() => undefined)
  }
}

async function applyCardOperation(
  db: Db,
  hash: string,
  row: { op: typeof userOp.$inferSelect; c: typeof card.$inferSelect },
  outcome: { success: boolean; txHash: string },
): Promise<void> {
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
      await keepFirstLimit(db, c, outcome.txHash)
      await openAtIssuer(db, c.id)
      return
    }
    case "card-limit": {
      const [next] = await db.select().from(cardLimit).where(eq(cardLimit.opHash, hash))
      if (!next) return
      if (!outcome.success) {
        await db
          .update(cardLimit)
          .set({ state: "dropped", endedAt: new Date() })
          .where(eq(cardLimit.allowanceId, next.allowanceId))
        return
      }
      await keepFirstLimit(db, c, c.approveTx)
      await db.transaction(async (tx) => {
        await tx
          .update(cardLimit)
          .set({ state: "replaced", endedAt: new Date() })
          .where(and(eq(cardLimit.cardId, c.id), eq(cardLimit.state, "live")))
        await tx
          .update(cardLimit)
          .set({ state: "live", approveTx: outcome.txHash })
          .where(eq(cardLimit.allowanceId, next.allowanceId))
        await tx
          .update(card)
          .set({
            allowanceId: next.allowanceId,
            capPerPeriod: next.capPerPeriod,
            maxPerSpend: next.maxPerSpend,
            period: next.period,
            shopKinds: next.shopKinds,
            startsAt: next.startsAt,
            approveTx: outcome.txHash,
            updatedAt: new Date(),
          })
          .where(eq(card.id, c.id))
        await queueCardNotice(tx, c.accountId, c.id, "limit", next.allowanceId, {
          cap: next.capPerPeriod.toString(),
          most: next.maxPerSpend.toString(),
          period: String(next.period),
        })
      })
      return
    }
    case "card-owed": {
      if (!outcome.success) return
      // what the payment covered: every purchase whose owed step was done before it was prepared
      const owed = await db
        .select({ p: purchase, s: purchaseStep })
        .from(purchaseStep)
        .innerJoin(purchase, eq(purchase.id, purchaseStep.purchaseId))
        .innerJoin(card, eq(card.id, purchase.cardId))
        .where(
          and(
            eq(card.accountId, row.op.accountId),
            eq(purchase.status, "owed"),
            eq(purchaseStep.kind, "owed"),
            lte(purchaseStep.doneAt, row.op.createdAt),
          ),
        )
      for (const { p, s } of owed) {
        await db
          .insert(purchaseStep)
          .values({
            purchaseId: p.id,
            kind: "owed_paid",
            amount: s.amount,
            ref: `owed_paid:${hash}:${s.id}`,
            tx: outcome.txHash,
            doneAt: new Date(),
          })
          .onConflictDoNothing()
        await db
          .update(purchase)
          .set({ status: "paid", updatedAt: new Date() })
          .where(and(eq(purchase.id, p.id), eq(purchase.status, "owed")))
      }
      return
    }
    case "card-stop": {
      if (!outcome.success) return moveCard(db, c.id, "ready")
      await moveCard(db, c.id, "stopping", { revokeTx: outcome.txHash })
      await queueCardNotice(db, c.accountId, c.id, "stopped", outcome.txHash)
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
  const agents = await agentsCard(db, c)
  if (agents) return agents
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

/** The card's first limit, kept as the start of its history (once; a card made before the history began too). */
async function keepFirstLimit(db: Db, c: typeof card.$inferSelect, approveTx: string | null) {
  if (!c.allowanceId) return
  const [any] = await db
    .select({ id: cardLimit.allowanceId })
    .from(cardLimit)
    .where(and(eq(cardLimit.cardId, c.id), inArray(cardLimit.state, ["live", "replaced"])))
    .limit(1)
  if (any) return
  await db
    .insert(cardLimit)
    .values({
      allowanceId: c.allowanceId,
      cardId: c.id,
      state: "live",
      capPerPeriod: c.capPerPeriod,
      maxPerSpend: c.maxPerSpend,
      period: c.period,
      shopKinds: c.shopKinds,
      startsAt: c.startsAt,
      approveTx,
      createdAt: c.createdAt,
    })
    .onConflictDoNothing()
}

export type LimitTerms = Pick<CardTerms, "cap" | "most" | "period" | "shopKinds">

/**
 * Change the limit: one Face ID revokes the card's allowance and approves the next with the same card key, its end
 * date kept. The token approval is set to exactly what every live card can still spend after the change. The new
 * limit's period starts now.
 */
export async function prepareLimit(
  db: Db,
  viewer: Viewer,
  cardId: string,
  next: LimitTerms,
): Promise<CardPrepared> {
  await dropStaleOperations(db, viewer.accountId)
  const [c] = await db
    .select()
    .from(card)
    .where(and(eq(card.id, cardId), eq(card.accountId, viewer.accountId)))
  const keys = await passkeysOf(db, viewer.accountId)
  if (!keys[0]) return condition("session-expired")
  const agents = c ? await agentsCard(db, c) : null
  if (agents) return agents
  if (!c?.allowanceId || (c.state !== "ready" && c.state !== "frozen")) {
    return condition("card-not-live")
  }
  // a one-purchase card keeps being one: its limit is its one purchase
  const terms: CardTerms = {
    name: c.name,
    onePurchase: c.onePurchase,
    cap: c.onePurchase ? next.most : next.cap,
    most: next.most,
    period: next.period,
    endsAt: c.endsAt,
    shopKinds: next.shopKinds,
  }
  if (!termsOk(terms)) return condition("card-terms")
  if (c.endsAt.getTime() - Date.now() < 3_600_000) return condition("card-not-live")

  const nowS = Number((await publicClient().getBlock({ blockTag: "latest" })).timestamp)
  const a = allowanceFor(viewer, terms, c.cardKey as Hex, nowS)
  const allowanceId = allowanceIdOf(a)
  const [required, old] = await Promise.all([
    publicClient().readContract({
      address: addresses.allowances,
      abi: allowancesAbi,
      functionName: "requiredApproval",
      args: [viewer.address],
    }) as Promise<bigint>,
    publicClient().readContract({
      address: addresses.allowances,
      abi: allowancesAbi,
      functionName: "allowances",
      args: [c.allowanceId as Hex],
    }) as Promise<readonly unknown[]>,
  ])
  // what the revoke takes out of the required approval: the old limit's lifetime not yet spent
  const oldLeft = old[5] ? 0n : (old[9] as bigint) - (old[10] as bigint)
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
      {
        to: addresses.tusd8,
        abi: erc20Abi,
        functionName: "approve",
        args: [addresses.allowances, required - oldLeft + a.lifetimeCap],
      },
      { to: addresses.allowances, abi: allowancesAbi, functionName: "approve", args: [a] },
    ],
    null,
  )
  const stored = await storeOperation(db, viewer, hash, op, c.id, "card-limit")
  if (stored) return stored
  await db.delete(cardLimit).where(and(eq(cardLimit.cardId, c.id), eq(cardLimit.state, "pending")))
  await db.insert(cardLimit).values({
    allowanceId,
    cardId: c.id,
    state: "pending",
    capPerPeriod: a.capPerPeriod,
    maxPerSpend: a.maxPerSpend,
    period: a.period,
    shopKinds: Number(a.shopKinds),
    startsAt: new Date(a.start * 1000),
    opHash: hash,
  })
  return ready(c.id, hash, keys)
}

/** What the account owes: a shop charged more than was held and Uchi paid the rest (read on chain). */
export async function owedOf(address: Hex): Promise<bigint> {
  try {
    return (await publicClient().readContract({
      address: addresses.cardHolds,
      abi: cardHoldsAbi,
      functionName: "owed",
      args: [address],
    })) as bigint
  } catch {
    return 0n
  }
}

/** Pay what is owed: one Face ID approves exactly that amount and pays it; new purchases go through again. */
export async function prepareOwed(
  db: Db,
  viewer: Viewer,
  cardId: string,
): Promise<CardPrepared | { kind: "none" }> {
  await dropStaleOperations(db, viewer.accountId)
  const [c] = await db
    .select({ id: card.id })
    .from(card)
    .where(and(eq(card.id, cardId), eq(card.accountId, viewer.accountId)))
  const keys = await passkeysOf(db, viewer.accountId)
  if (!keys[0]) return condition("session-expired")
  if (!c) return condition("card-not-live")
  const [owed, balance] = await Promise.all([
    owedOf(viewer.address),
    publicClient().readContract({
      address: addresses.tusd8,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [viewer.address],
    }) as Promise<bigint>,
  ])
  if (owed === 0n) return { kind: "none" }
  if (balance < owed) {
    return condition("not-enough-dollars", { balance: formatUsd(balance), total: formatUsd(owed) })
  }
  const key = keys[0]
  const { op, hash } = await buildOperation(
    viewer.address,
    { qx: key.qx as Hex, qy: key.qy as Hex },
    [
      {
        to: addresses.tusd8,
        abi: erc20Abi,
        functionName: "approve",
        args: [addresses.cardHolds, owed],
      },
      {
        to: addresses.cardHolds,
        abi: cardHoldsAbi,
        functionName: "payOwed",
        args: [viewer.address, owed],
      },
    ],
    null,
  )
  const stored = await storeOperation(db, viewer, hash, op, c.id, "card-owed")
  if (stored) return stored
  return ready(c.id, hash, keys)
}

/** The card's earlier limits, newest first (the live one is the card itself). */
export async function limitHistory(db: Db, cardId: string) {
  const rows = await db
    .select()
    .from(cardLimit)
    .where(and(eq(cardLimit.cardId, cardId), eq(cardLimit.state, "replaced")))
    .orderBy(desc(cardLimit.createdAt))
  return rows.map((r) => ({
    cap: r.capPerPeriod.toString(),
    most: r.maxPerSpend.toString(),
    period: PERIOD_NAME[r.period] ?? "30d",
    shopKinds: [0, 1, 2, 3, 4].filter((k) => ((r.shopKinds >> k) & 1) === 1),
    startsAt: r.startsAt.toISOString(),
    endedAt: r.endedAt?.toISOString() ?? null,
    approveTx: r.approveTx,
  }))
}

/** Freeze or unfreeze: at the issuer only (no Face ID, nothing on chain); holds already made still finish. */
export async function setFrozen(db: Db, viewer: Viewer, cardId: string, frozen: boolean) {
  const [c] = await db
    .select()
    .from(card)
    .where(and(eq(card.id, cardId), eq(card.accountId, viewer.accountId)))
  if (!c?.issuerToken) return { kind: "missing" as const }
  // a card Uchi froze opens only from the ops console
  if (!frozen && c.opsFrozenReason) return { kind: "held-by-uchi" as const }
  if (frozen ? c.state !== "ready" : c.state !== "frozen")
    return { kind: "unchanged" as const, state: c.state }
  await updateCard(issuer(), c.issuerToken, { state: frozen ? "PAUSED" : "OPEN" })
  await moveCard(db, c.id, frozen ? "frozen" : "ready")
  await queueCardNotice(db, c.accountId, c.id, frozen ? "frozen" : "unfrozen", String(Date.now()))
  return { kind: "done" as const, state: frozen ? "frozen" : "ready" }
}

/** A one-time session for the issuer's own details frames (after a fresh Face ID on the page). */
export async function cardDetails(db: Db, viewer: Viewer, cardId: string) {
  const [c] = await db
    .select()
    .from(card)
    .where(and(eq(card.id, cardId), eq(card.accountId, viewer.accountId)))
  return c ? detailsFor(db, c) : null
}

/** The issuer's details session for a card (its owner after Face ID, or its holder after a tap); the owner is told. */
export async function detailsFor(db: Db, c: typeof card.$inferSelect, by?: string) {
  if (!c.issuerToken || !["ready", "frozen"].includes(c.state)) return null
  const s = await detailsSession(issuer(), c.issuerToken, env.appOrigin())
  await queueCardNotice(
    db,
    c.accountId,
    c.id,
    "details",
    String(Date.now()),
    by ? { holder: by } : {},
  )
  return {
    ...s,
    // the issuer's own frames load from its host for this environment (its browser kit knows the address)
    env: lithicEnv() === "sandbox" ? ("SANDBOX" as const) : ("PRODUCTION" as const),
  }
}

// ------------------------------------------------------------------ the test network's shop

export const TRY_PURCHASES = CARD_TRY_PURCHASES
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
  return c ? tryOnCard(c, input) : { kind: "missing" as const }
}

/** A test purchase on a card (its owner's, or its holder's through `/c`). */
export async function tryOnCard(
  c: typeof card.$inferSelect,
  input: { kind: TryPurchase; cents?: number },
) {
  if (!c.issuerToken) return { kind: "missing" as const }
  const p = TRY_PURCHASES[input.kind]
  const r = await simulatePurchase(issuer(), lithicEnv() === "sandbox", {
    cardToken: c.issuerToken,
    cents: input.cents ?? p.cents,
    shop: p.shop,
    mcc: p.mcc,
  })
  return { kind: "sent" as const, issuerToken: r.token }
}

export type ShopAction = "charge" | "charge-less" | "charge-more" | "cancel" | "refund" | "expire"

/** Be the shop on a test purchase; the worker then reads the purchase back and follows it on chain. */
export async function actAsShop(db: Db, viewer: Viewer, purchaseId: string, action: ShopAction) {
  const [row] = await db
    .select({ p: purchase, c: card })
    .from(purchase)
    .innerJoin(card, eq(card.id, purchase.cardId))
    .where(and(eq(purchase.id, purchaseId), eq(purchase.accountId, viewer.accountId)))
  return row ? shopOn(db, row, action) : { kind: "missing" as const }
}

/** Be the shop on one purchase of a card (its owner, or its holder on a purchase made while they hold it). */
export async function shopOn(
  db: Db,
  row: { p: typeof purchase.$inferSelect; c: typeof card.$inferSelect },
  action: ShopAction,
) {
  if (!row.c.issuerToken) return { kind: "missing" as const }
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
    case "expire": {
      // the issuer lets the rest of its hold run out (what a shop that charged less leaves behind); the worker then
      // gives the rest of the hold on Aevum back
      const tx = await getTransaction(call, row.p.issuerToken)
      const rest = Math.abs(tx.amounts?.hold?.amount ?? 0)
      if (rest === 0) return { kind: "nothing-held" as const }
      await simulateCancel(call, sandbox, row.p.issuerToken, rest, "AUTHORIZATION_EXPIRY")
      break
    }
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

// ------------------------------------------------------------------ what the app shows

const PERIOD_NAME: Record<number, CardView["period"]> = {
  86400: "day",
  604800: "week",
  2592000: "30d",
}

export async function availableOf(allowanceId: string | null) {
  if (!allowanceId) return null
  try {
    const [active, , periodEnd, spent, left] = (await publicClient().readContract({
      address: addresses.allowances,
      abi: allowancesAbi,
      functionName: "available",
      args: [allowanceId as Hex],
    })) as readonly [boolean, bigint, bigint, bigint, bigint]
    if (!active && spent === 0n && periodEnd === 0n) return null
    return { spent, left, periodEnd }
  } catch {
    return null
  }
}

export async function cardView(c: typeof card.$inferSelect): Promise<CardView> {
  const live = ["ready", "frozen", "making", "stopping"].includes(c.state)
  const a = live ? await availableOf(c.allowanceId) : null
  const bits = c.shopKinds
  return {
    id: c.id,
    name: c.name,
    state: c.state === "ready" && c.endsAt.getTime() <= Date.now() ? "ended" : c.state,
    last4: c.last4,
    expMonth: c.expMonth,
    expYear: c.expYear,
    cap: c.capPerPeriod.toString(),
    most: c.maxPerSpend.toString(),
    period: PERIOD_NAME[c.period] ?? "30d",
    startsAt: c.startsAt.toISOString(),
    endsAt: c.endsAt.toISOString(),
    shopKinds: [0, 1, 2, 3, 4].filter((k) => ((bits >> k) & 1) === 1),
    onePurchase: c.onePurchase,
    spent: a ? a.spent.toString() : null,
    left: a ? a.left.toString() : null,
    periodEndsAt: a ? new Date(Number(a.periodEnd) * 1000).toISOString() : null,
    approveTx: c.approveTx,
    revokeTx: c.revokeTx,
    createdAt: c.createdAt.toISOString(),
    stoppedAt: c.stoppedAt?.toISOString() ?? null,
    agentGrantId: c.agentGrantId,
    frozenByUchi: c.state === "frozen" ? c.opsFrozenReason : null,
  }
}

export function purchaseView(
  p: typeof purchase.$inferSelect,
  c: Pick<typeof card.$inferSelect, "name" | "last4" | "state">,
  steps: (typeof purchaseStep.$inferSelect)[],
  by: string | null = null,
): PurchaseView {
  return {
    id: p.id,
    by,
    issuerRef: p.issuerToken.slice(-6),
    holdId: p.holdId,
    cardId: p.cardId,
    cardName: c.name,
    last4: c.last4,
    cardState: c.state,
    status: p.status,
    shop: p.shop,
    mcc: p.mcc,
    shopKind: p.shopKind,
    asked: p.asked.toString(),
    held: p.held.toString(),
    captured: p.captured.toString(),
    returned: p.returned.toString(),
    refunded: p.refunded.toString(),
    owed: p.owed.toString(),
    declineReason: p.declineReason,
    declineValues: p.declineValues ?? null,
    decidedMs: p.decidedMs,
    holdTx: p.status === "declined" || p.status === "late_back" ? null : p.holdTx,
    refusalTx: p.refusalTx,
    expiresAt: p.expiresAt?.toISOString() ?? null,
    createdAt: p.createdAt.toISOString(),
    endedAt: p.endedAt?.toISOString() ?? null,
    steps: steps
      .filter((s) => s.amount > 0n || s.kind === "release_expired")
      .map((s) => ({
        kind: s.kind,
        amount: s.amount.toString(),
        tx: s.tx,
        at: s.doneAt?.toISOString() ?? null,
      })),
  }
}

/** The account's cards with this period's numbers from the chain. */
export async function cardViews(db: Db, accountId: string): Promise<CardView[]> {
  return Promise.all((await cardsOf(db, accountId)).map(cardView))
}

/** The times each card was held by someone it was shared with: a purchase inside one reads "Mum · shop". */
export async function holdsOf(db: Db, cardIds: string[]) {
  if (cardIds.length === 0) return []
  return db
    .select({
      cardId: cardShare.cardId,
      name: cardShare.name,
      from: cardShare.claimedAt,
      to: cardShare.endedAt,
    })
    .from(cardShare)
    .where(and(inArray(cardShare.cardId, cardIds), isNotNull(cardShare.claimedAt)))
}

export const heldBy = (
  holds: Awaited<ReturnType<typeof holdsOf>>,
  p: { cardId: string; createdAt: Date },
): string | null =>
  holds.find(
    (h) =>
      h.cardId === p.cardId &&
      h.from !== null &&
      h.from <= p.createdAt &&
      (h.to === null || p.createdAt <= h.to),
  )?.name ?? null

/** Purchases, newest first: all of the account's, or one card's. */
export async function purchaseViews(
  db: Db,
  accountId: string,
  cardId?: string,
  limit = 50,
): Promise<PurchaseView[]> {
  const rows = await db
    .select({ p: purchase, c: card })
    .from(purchase)
    .innerJoin(card, eq(card.id, purchase.cardId))
    .where(and(eq(purchase.accountId, accountId), ...(cardId ? [eq(purchase.cardId, cardId)] : [])))
    .orderBy(desc(purchase.createdAt))
    .limit(limit)
  if (rows.length === 0) return []
  const steps = await db
    .select()
    .from(purchaseStep)
    .where(
      inArray(
        purchaseStep.purchaseId,
        rows.map((r) => r.p.id),
      ),
    )
  const holds = await holdsOf(db, [...new Set(rows.map((r) => r.c.id))])
  return rows.map((r) =>
    purchaseView(
      r.p,
      r.c,
      steps.filter((s) => s.purchaseId === r.p.id),
      heldBy(holds, r.p),
    ),
  )
}

/** One purchase, the account's own; or by the issuer's id (the Try panel follows its purchase by it). */
export async function purchaseFor(
  db: Db,
  accountId: string,
  by: { id: string } | { issuerToken: string },
): Promise<PurchaseView | null> {
  const [r] = await db
    .select({ p: purchase, c: card })
    .from(purchase)
    .innerJoin(card, eq(card.id, purchase.cardId))
    .where(
      and(
        eq(purchase.accountId, accountId),
        "id" in by ? eq(purchase.id, by.id) : eq(purchase.issuerToken, by.issuerToken),
      ),
    )
  if (!r) return null
  const steps = await db.select().from(purchaseStep).where(eq(purchaseStep.purchaseId, r.p.id))
  return purchaseView(r.p, r.c, steps, heldBy(await holdsOf(db, [r.c.id]), r.p))
}
