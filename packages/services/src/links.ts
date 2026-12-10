/**
 * Pay links (acceptance/S04.md; product-fidelity/flows/pay-link.md). Someone at home sets a bill up and shares
 * `/p/<id>`; anyone with it pays, with Face ID or from a wallet, one payer at a time. The link's chain id is
 * keccak256(id, attempt), so the same address can be paid again after a refund (Codex #13).
 */
import { randomBytes } from "node:crypto"
import type {
  BillAsk,
  LinkView,
  Prepared,
  Preview,
  PrivatePayment,
  PublicPayment,
  WalletPrepared,
} from "@uchi/api"
import { addresses, billEscrowAbi } from "@uchi/chain"
import { LINK_LIMITS, LINK_QUOTE_TTL_MS, LINK_TTL_MS, WALLET_SEND_MARGIN_MS } from "@uchi/config"
import {
  type ConditionId,
  formatUsd,
  type LinkState,
  linkState,
  maskName,
  mayChange,
  mayLease,
  sameName,
} from "@uchi/core"
import { account, chainSend, type Db, payLink, payment, quote, sticker } from "@uchi/db"
import { and, desc, eq, gt, isNotNull, isNull, lte, or, sql } from "drizzle-orm"
import {
  type Address,
  encodePacked,
  getAddress,
  type Hex,
  hashDomain,
  keccak256,
  parseAbi,
} from "viem"
import type { Viewer } from "./auth.ts"
import type { BillProblem } from "./bills.ts"
import { balanceOf, publicClient, readOrders } from "./chain.ts"
import { newId, random32 } from "./crypto.ts"
import type { Device } from "./device.ts"
import { enqueue, QUEUES } from "./jobs.ts"
import { LaneBusy, Refused, send } from "./lanes.ts"
import { notify, topics } from "./notify.ts"
import { payingPaused } from "./ops.ts"
import { prepare } from "./pay.ts"
import { applyChain, movePayment, privatePayment, publicPayment } from "./payments.ts"
import { makePreview, price, signQuote, storedOrder } from "./quotes.ts"

export type LinkRow = typeof payLink.$inferSelect
/** Who is asking: the signed-in account, this browser, or both. */
export type Actor = { viewer: Viewer | null; device: Device | null }

type Condition = { kind: "condition"; id: ConditionId; values: Record<string, string> }
const condition = (id: ConditionId, values: Record<string, string> = {}): Condition => ({
  kind: "condition",
  id,
  values,
})

/** The link on chain for this attempt. */
export const linkChainId = (id: string, attempt: number): Hex =>
  keccak256(encodePacked(["string", "uint32"], [id, attempt]))

const newLinkId = () => randomBytes(16).toString("base64url")

export const isOwner = (l: LinkRow, a: Actor): boolean =>
  (l.ownerAccountId !== null && a.viewer?.accountId === l.ownerAccountId) ||
  (l.ownerDeviceId !== null && a.device?.id === l.ownerDeviceId)

const shortAddress = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`

async function load(db: Db, id: string) {
  const [link] = await db.select().from(payLink).where(eq(payLink.id, id))
  if (!link) return null
  const row = link.paymentId
    ? ((
        await db
          .select({ p: payment, q: quote, kind: account.kind, address: account.address })
          .from(payment)
          .innerJoin(quote, eq(quote.id, payment.quoteId))
          .innerJoin(account, eq(account.id, payment.accountId))
          .where(eq(payment.id, link.paymentId))
      )[0] ?? null)
    : null
  return { link, row }
}

function stateOf(link: LinkRow, paymentStatus: PaymentRowStatus | null, now: number): LinkState {
  return linkState(
    {
      status: link.status,
      expiresAt: link.expiresAt.getTime(),
      leaseUntil: link.leaseUntil?.getTime() ?? null,
      payment: paymentStatus ? { status: paymentStatus } : null,
    },
    now,
  )
}
type PaymentRowStatus = (typeof payment.$inferSelect)["status"]

/** The link as this actor may see it (D-S04-5): the asker and the payer see the payment's private side. */
export async function viewLink(
  db: Db,
  id: string,
  actor: Actor,
  now = Date.now(),
): Promise<LinkView | null> {
  const found = await load(db, id)
  if (!found) return null
  const { link, row } = found
  const owner = isOwner(link, actor)
  const payer =
    row !== null &&
    ((actor.viewer !== null && row.p.accountId === actor.viewer.accountId) ||
      (actor.device !== null && row.p.payerDeviceId === actor.device.id))
  const ask = link.ask as BillAsk
  const entitled = owner || payer || (await stickerOwner(db, link, actor))
  let paymentView: PublicPayment | PrivatePayment | null = null
  if (row) paymentView = entitled ? privatePayment(row.p, row.q) : publicPayment(row.p, row.q)
  return {
    id: link.id,
    state: stateOf(link, row?.p.status ?? null, now),
    askedBy: link.askedBy,
    note: link.note,
    createdAt: link.createdAt.toISOString(),
    expiresAt: link.expiresAt.toISOString(),
    leaseUntil:
      link.leaseUntil && link.leaseUntil.getTime() > now ? link.leaseUntil.toISOString() : null,
    replacedBy: link.replacedBy,
    bill: {
      kind: ask.kind,
      serviceId: ask.serviceId,
      variant: ask.variant ?? null,
      plan: row?.q.planName ?? ask.plan ?? null,
      numberLast4: ask.number.slice(-4),
      nameMasked: maskName(link.verifiedName),
      kobo: link.kobo.toString(),
    },
    viewer: { owner, payer, signedIn: actor.viewer !== null },
    owner: owner ? { number: ask.number, verifiedName: link.verifiedName, ask } : null,
    payment: paymentView,
    paidFrom: row && row.kind === "wallet" ? shortAddress(getAddress(row.address)) : null,
    paidBefore: await paidBefore(db, ask, actor),
    serverNow: new Date(now).toISOString(),
  }
}

/** A link a tap sticker made has no owner: the sticker's owner is its asker for the token (D-S04-5). */
async function stickerOwner(db: Db, link: LinkRow, actor: Actor): Promise<boolean> {
  if (!link.stickerId || !actor.viewer) return false
  const [row] = await db
    .select({ id: sticker.id })
    .from(sticker)
    .where(and(eq(sticker.id, link.stickerId), eq(sticker.accountId, actor.viewer.accountId)))
  return row !== undefined
}

/** Our own payment rows, delivered to this biller and number, from this account or this browser's wallets. */
export async function paidBefore(db: Db, ask: BillAsk, actor: Actor): Promise<boolean> {
  const whose = []
  if (actor.viewer) whose.push(eq(payment.accountId, actor.viewer.accountId))
  if (actor.device) whose.push(eq(payment.payerDeviceId, actor.device.id))
  if (whose.length === 0) return false
  const [hit] = await db
    .select({ id: payment.id })
    .from(payment)
    .where(
      and(
        or(...whose),
        eq(payment.serviceId, ask.serviceId),
        eq(payment.number, ask.number),
        eq(payment.status, "delivered"),
      ),
    )
    .limit(1)
  return hit !== undefined
}

/** The links this actor asked for, newest first (the account's, and this browser's if it isn't signed in). */
export async function myLinks(db: Db, actor: Actor, now = Date.now()): Promise<LinkView[]> {
  const mine = []
  if (actor.viewer) mine.push(eq(payLink.ownerAccountId, actor.viewer.accountId))
  if (actor.device) mine.push(eq(payLink.ownerDeviceId, actor.device.id))
  if (mine.length === 0) return []
  const rows = await db
    .select({ id: payLink.id })
    .from(payLink)
    .where(
      and(
        or(...mine),
        eq(payLink.status, "open"),
        gt(payLink.createdAt, new Date(now - 30 * 24 * 3_600_000)),
      ),
    )
    .orderBy(desc(payLink.createdAt))
    .limit(20)
  const views = await Promise.all(rows.map((r) => viewLink(db, r.id, actor, now)))
  return views.filter((v): v is LinkView => v !== null)
}

/**
 * Makes a link from a bill: priced and name-checked now, so the link carries the name its payer will see compared
 * with a fresh check (Codex #12). Signed out, the browser owns it until it signs in.
 */
export async function makeLink(
  db: Db,
  actor: Actor,
  req: {
    ask: BillAsk
    askedBy: string
    note?: string | undefined
    savedBillId?: string | undefined
  },
  now = Date.now(),
  replaces?: LinkRow,
): Promise<{ kind: "made"; link: LinkView } | BillProblem> {
  const owner = actor.viewer
    ? { ownerAccountId: actor.viewer.accountId, ownerDeviceId: null }
    : actor.device
      ? { ownerAccountId: null, ownerDeviceId: actor.device.id }
      : null
  if (!owner) throw new Error("a link needs an account or a device")
  const [made] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(payLink)
    .where(
      and(
        owner.ownerAccountId
          ? eq(payLink.ownerAccountId, owner.ownerAccountId)
          : eq(payLink.ownerDeviceId, owner.ownerDeviceId as string),
        gt(payLink.createdAt, new Date(now - 24 * 3_600_000)),
      ),
    )
  if ((made?.n ?? 0) >= LINK_LIMITS.perDay) return condition("sponsor-limit")

  const p = await price(db, req.ask, now)
  if ("kind" in p) return p
  const id = newLinkId()
  await db.transaction(async (tx) => {
    await tx.insert(payLink).values({
      id,
      ...owner,
      askedBy: req.askedBy.trim(),
      note: req.note?.trim() || null,
      ask: p.ask,
      verifiedName: p.verifiedName,
      kobo: p.bill.kobo,
      savedBillId: req.savedBillId ?? replaces?.savedBillId ?? null,
      expiresAt: new Date(now + LINK_TTL_MS),
    })
    if (replaces) {
      await tx
        .update(payLink)
        .set({ status: "replaced", replacedBy: id, endedAt: new Date(now) })
        .where(eq(payLink.id, replaces.id))
    }
  })
  if (actor.viewer) await notify(db, topics.account(actor.viewer.accountId))
  const link = await viewLink(db, id, actor, now)
  if (!link) throw new Error("link not saved")
  return { kind: "made", link }
}

/** Locks the link's row for a change by its asker; refuses while someone holds a quote for it (Codex #4). */
async function forChange(
  db: Db,
  id: string,
  actor: Actor,
  now: number,
): Promise<{ link: LinkRow } | Condition | null> {
  const found = await load(db, id)
  if (!found) return null
  if (!isOwner(found.link, actor)) return condition("link-not-yours", { asker: found.link.askedBy })
  const state = stateOf(found.link, found.row?.p.status ?? null, now)
  if (state === "cancelled") return condition("link-cancelled")
  if (state === "replaced")
    return condition("link-replaced", { newId: found.link.replacedBy ?? "" })
  if (state === "paid") return condition("link-paid")
  if (!mayChange(state)) return condition("link-being-paid")
  return { link: found.link }
}

/** Edit before anyone pays: a new link takes its place; the old one points at it (D-S04-2). */
export async function editLink(
  db: Db,
  id: string,
  actor: Actor,
  req: { ask: BillAsk; askedBy: string; note?: string | undefined },
  now = Date.now(),
): Promise<{ kind: "made"; link: LinkView } | BillProblem | null> {
  const ok = await forChange(db, id, actor, now)
  if (!ok || "kind" in ok) return ok
  // the row lock: a payer taking the lease between the check above and the swap waits, then finds it replaced
  return db.transaction(async (tx) => {
    const [locked] = await tx.select().from(payLink).where(eq(payLink.id, id)).for("update")
    if (!locked || (locked.leaseUntil && locked.leaseUntil.getTime() > now)) {
      return condition("link-being-paid")
    }
    return makeLink(tx as unknown as Db, actor, req, now, locked)
  })
}

export async function cancelLink(
  db: Db,
  id: string,
  actor: Actor,
  now = Date.now(),
): Promise<{ kind: "cancelled"; link: LinkView } | Condition | null> {
  const ok = await forChange(db, id, actor, now)
  if (!ok || "kind" in ok) return ok
  const [done] = await db
    .update(payLink)
    .set({ status: "cancelled", endedAt: new Date(now) })
    .where(
      and(
        eq(payLink.id, id),
        eq(payLink.status, "open"),
        or(isNull(payLink.leaseUntil), lte(payLink.leaseUntil, new Date(now))),
      ),
    )
    .returning({ id: payLink.id })
  if (!done) return condition("link-being-paid")
  if (actor.viewer) await notify(db, topics.account(actor.viewer.accountId))
  const link = await viewLink(db, id, actor, now)
  return link ? { kind: "cancelled", link } : null
}

/** Ask again after a refund or once it expired: the same address opens for another 72 h, as a new attempt. */
export async function askAgain(
  db: Db,
  id: string,
  actor: Actor,
  now = Date.now(),
): Promise<{ kind: "made"; link: LinkView } | Condition | null> {
  const ok = await forChange(db, id, actor, now)
  if (!ok || "kind" in ok) return ok
  await db
    .update(payLink)
    .set({
      attempt: ok.link.paymentId ? ok.link.attempt + 1 : ok.link.attempt,
      paymentId: null,
      leaseHolder: null,
      leaseUntil: null,
      expiresAt: new Date(now + LINK_TTL_MS),
    })
    .where(eq(payLink.id, id))
  const link = await viewLink(db, id, actor, now)
  return link ? { kind: "made", link } : null
}

/**
 * The lease (D-S04-3): one payer at a time, for exactly as long as the quote made for them (Codex #3). Before a new
 * payer takes it, the last attempt's money is checked on chain, so a funding mined just before its quote ran out is
 * never mistaken for an open link.
 */
async function lease(
  db: Db,
  id: string,
  holder: string,
  now: number,
): Promise<{ link: LinkRow; payBy: number } | Condition | null> {
  const found = await load(db, id)
  if (!found) return null
  if (found.row && found.row.p.status === "signing" && found.link.leaseHolder !== holder) {
    const [order] = await readOrders([found.row.p.orderId as Hex])
    if (order && order.status !== "none") return condition("link-paid")
  }
  return db.transaction(async (tx) => {
    const [link] = await tx.select().from(payLink).where(eq(payLink.id, id)).for("update")
    if (!link) return null
    const [p] = link.paymentId
      ? await tx
          .select({ status: payment.status })
          .from(payment)
          .where(eq(payment.id, link.paymentId))
      : []
    const state = stateOf(link, p?.status ?? null, now)
    if (!mayLease(state, link.leaseHolder === holder)) {
      if (state === "being_paid") return condition("link-being-paid")
      if (state === "expired") return condition("link-expired", { asker: link.askedBy })
      if (state === "cancelled") return condition("link-cancelled")
      if (state === "replaced") return condition("link-replaced", { newId: link.replacedBy ?? "" })
      return condition("link-paid")
    }
    const until = Math.min(now + LINK_QUOTE_TTL_MS, link.expiresAt.getTime())
    if (until - now < WALLET_SEND_MARGIN_MS * 2) {
      return condition("link-expired", { asker: link.askedBy })
    }
    // a refunded attempt is over: the next payer pays a new one (same address, new chain id)
    const fresh = state === "refunded"
    const [leased] = await tx
      .update(payLink)
      .set({
        leaseHolder: holder,
        leaseUntil: new Date(until),
        ...(fresh ? { attempt: link.attempt + 1, paymentId: null } : {}),
      })
      .where(eq(payLink.id, id))
      .returning()
    if (!leased) return null
    return { link: leased, payBy: Math.floor(until / 1000) }
  })
}

/** Lets go of a lease whose quote was never handed to anyone (a refusal before signing). */
async function release(db: Db, id: string, holder: string) {
  await db
    .update(payLink)
    .set({ leaseHolder: null, leaseUntil: null })
    .where(and(eq(payLink.id, id), eq(payLink.leaseHolder, holder), isNull(payLink.paymentId)))
}

function termsOf(link: LinkRow, payBy: number) {
  return {
    id: link.id,
    attempt: link.attempt,
    linkId: linkChainId(link.id, link.attempt),
    payBy,
    expectName: link.verifiedName,
    ask: link.ask as BillAsk,
  }
}

/** Pay a link with Face ID: the S02 path with the link's quote, its payer this account (D-S04-4). */
export async function payLinkWithPasskey(
  db: Db,
  viewer: Viewer,
  id: string,
  previewId: string,
  now = Date.now(),
): Promise<Prepared | { kind: "missing" } | { kind: "invalid"; field: string } | null> {
  const holder = `account:${viewer.accountId}`
  const leased = await lease(db, id, holder, now)
  if (!leased || "kind" in leased) return leased
  const r = await prepare(db, viewer, previewId, now, termsOf(leased.link, leased.payBy))
  if (r.kind !== "ready") {
    await release(db, id, holder)
    return r
  }
  await db.update(payLink).set({ paymentId: r.paymentId }).where(eq(payLink.id, id))
  await notify(db, topics.link(id))
  return r
}

// ------------------------------------------------------------------ a wallet pays (D-S04-4, Codex #1, #5, #6)

const tokenAbi = parseAbi([
  "function name() view returns (string)",
  "function version() view returns (string)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
])

let domainCache: WalletDomain | null = null
type WalletDomain = { name: string; version: string; chainId: number; verifyingContract: Address }

/** tUSD8's EIP-712 domain, read from the token and checked against its own separator (Codex #5). */
export async function tokenDomain(): Promise<WalletDomain> {
  if (domainCache) return domainCache
  const client = publicClient()
  const [name, version, separator, chainId] = await Promise.all([
    client.readContract({ address: addresses.tusd8, abi: tokenAbi, functionName: "name" }),
    client.readContract({ address: addresses.tusd8, abi: tokenAbi, functionName: "version" }),
    client.readContract({
      address: addresses.tusd8,
      abi: tokenAbi,
      functionName: "DOMAIN_SEPARATOR",
    }),
    client.getChainId(),
  ])
  const domain = { name, version, chainId, verifyingContract: addresses.tusd8 }
  const computed = hashDomain({
    domain: { ...domain, chainId: BigInt(chainId) },
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
    },
  })
  if (computed !== separator) throw new Error("tUSD8's domain doesn't match its separator")
  domainCache = domain
  return domain
}

export const RECEIVE_TYPES = {
  ReceiveWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const

/** The wallet's own account row: its address, its own recipient salt, no passkey (Codex #1, #15). */
async function walletAccount(db: Db, address: Address): Promise<Viewer> {
  const lower = address.toLowerCase()
  await db
    .insert(account)
    .values({ address: lower, recipientSalt: random32(), kind: "wallet" })
    .onConflictDoNothing({ target: account.address })
  const [a] = await db.select().from(account).where(eq(account.address, lower))
  if (!a) throw new Error("wallet account not saved")
  return {
    accountId: a.id,
    address: a.address as Hex,
    recipientSalt: a.recipientSalt as Hex,
    contactPhone: null,
  }
}

/**
 * A wallet pays: lease, quote naming the wallet as payer (a refund goes back to it), the payment stored with this
 * browser as the one entitled to its token, then the EIP-3009 message to sign. Nothing is broadcast here.
 */
export async function prepareWallet(
  db: Db,
  device: Device,
  id: string,
  previewId: string,
  address: Address,
  now = Date.now(),
): Promise<WalletPrepared | { kind: "missing" } | null> {
  const from = getAddress(address)
  const holder = `wallet:${from.toLowerCase()}`
  const leased = await lease(db, id, holder, now)
  if (!leased || "kind" in leased) return leased
  const payer = await walletAccount(db, from)
  const terms = termsOf(leased.link, leased.payBy)
  const signed = await signQuote(
    db,
    previewId,
    { id: payer.accountId, address: from, recipientSalt: payer.recipientSalt },
    now,
    terms,
  )
  if (signed.kind !== "signed") {
    await release(db, id, holder)
    if (signed.kind === "invalid") return { kind: "missing" }
    return signed
  }
  const q = signed.quote
  const balance = await balanceOf(from)
  if (balance < q.order.amount) {
    await release(db, id, holder)
    return condition("wallet-not-enough", {
      balance: formatUsd(balance),
      total: formatUsd(q.order.amount),
    })
  }
  const ask = q.priced.ask
  const paymentId = newId("p")
  await db.transaction(async (tx) => {
    await tx.insert(payment).values({
      id: paymentId,
      accountId: payer.accountId,
      quoteId: q.row.id,
      orderId: q.orderId,
      kind: ask.kind,
      serviceId: ask.serviceId,
      number: ask.number,
      numberLast4: ask.number.slice(-4),
      verifiedName: q.priced.verifiedName,
      kobo: q.priced.bill.kobo,
      usd: q.order.amount,
      receiptSlug: newId("r").slice(2),
      linkId: terms.id,
      linkAttempt: terms.attempt,
      payerDeviceId: device.id,
    })
    await tx.update(payLink).set({ paymentId }).where(eq(payLink.id, id))
  })
  await notify(db, topics.link(id))
  const domain = await tokenDomain()
  return {
    kind: "ready",
    paymentId,
    typedData: {
      domain,
      types: RECEIVE_TYPES as unknown as Record<string, { name: string; type: string }[]>,
      primaryType: "ReceiveWithAuthorization",
      message: {
        from,
        to: addresses.billEscrow,
        value: q.order.amount.toString(),
        validAfter: "0",
        validBefore: String(q.order.payBy),
        nonce: q.orderId,
      },
    },
    expiresAt: new Date(q.order.payBy * 1000).toISOString(),
  }
}

/**
 * The wallet's signature: checked here (an EOA, or a contract wallet through ERC-1271 on Aevum), saved on the payment
 * before anything is sent, then handed to the worker's relayer (Codex #6). Only the browser that asked may submit.
 */
export async function submitWallet(
  db: Db,
  device: Device,
  id: string,
  paymentId: string,
  signature: Hex,
  now = Date.now(),
): Promise<{ kind: "sent"; paymentId: string } | Condition | { kind: "refused" } | null> {
  const [row] = await db
    .select({ p: payment, q: quote, address: account.address })
    .from(payment)
    .innerJoin(quote, eq(quote.id, payment.quoteId))
    .innerJoin(account, eq(account.id, payment.accountId))
    .where(and(eq(payment.id, paymentId), eq(payment.linkId, id)))
  if (!row || row.p.payerDeviceId !== device.id) return null
  if (row.p.status !== "signing") return { kind: "sent", paymentId }
  const order = storedOrder(row.q)
  if (!order) return null
  if (order.payBy * 1000 - now < WALLET_SEND_MARGIN_MS) return condition("quote-expired")
  const domain = await tokenDomain()
  const good = await publicClient()
    .verifyTypedData({
      address: getAddress(row.address),
      domain: { ...domain, chainId: BigInt(domain.chainId) },
      types: RECEIVE_TYPES,
      primaryType: "ReceiveWithAuthorization",
      message: {
        from: getAddress(row.address),
        to: addresses.billEscrow,
        value: order.amount,
        validAfter: 0n,
        validBefore: BigInt(order.payBy),
        nonce: row.p.orderId as Hex,
      },
      signature,
    })
    .catch(() => false)
  if (!good) return { kind: "refused" }
  await db
    .update(payment)
    .set({ authSig: signature, updatedAt: new Date() })
    .where(and(eq(payment.id, paymentId), eq(payment.status, "signing")))
  await enqueue(
    QUEUES.relay,
    { kind: "fund-wallet", id: paymentId },
    { singletonKey: `fund:${paymentId}` },
  )
  return { kind: "sent", paymentId }
}

/**
 * The worker sends a wallet's funding on the relayer lane. Safe to run again: it reads the order first, the lane
 * finishes any send left in flight before a new one, and a second send is refused by the chain before it costs gas.
 */
export async function fundFromWallet(db: Db, paymentId: string, now = Date.now()): Promise<void> {
  const [row] = await db
    .select({ p: payment, q: quote, address: account.address })
    .from(payment)
    .innerJoin(quote, eq(quote.id, payment.quoteId))
    .innerJoin(account, eq(account.id, payment.accountId))
    .where(eq(payment.id, paymentId))
  if (row?.p.status !== "signing" || !row.p.authSig) return
  const order = storedOrder(row.q)
  if (!order || !row.q.quoteSig) return
  if (await settleIfFunded(db, row.p.id, row.p.orderId as Hex, row.address, row.p.usd, null)) return
  // too late to send, or paused by the operator since the wallet signed (S07): nothing is sent
  if (order.payBy * 1000 - now < WALLET_SEND_MARGIN_MS || (await payingPaused(db)).paused) {
    await db.transaction((tx) =>
      movePayment(tx, paymentId, "not_funded", { endedAt: new Date(now) }),
    )
    await linkChanged(db, row.p.linkId, row.p.accountId)
    return
  }
  try {
    const sent = await send(
      db,
      "relayer",
      {
        to: addresses.billEscrow,
        abi: billEscrowAbi,
        functionName: "fundWithAuthorization",
        args: [order, row.q.quoteSig as Hex, getAddress(row.address), row.p.authSig as Hex],
      },
      { purpose: "fund_wallet", subject: paymentId },
    )
    if (sent.status === "mined") {
      await settleIfFunded(db, row.p.id, row.p.orderId as Hex, row.address, row.p.usd, sent.hash)
      return
    }
  } catch (e) {
    if (e instanceof LaneBusy) throw e
    if (!(e instanceof Refused)) throw e
    // refused before sending: maybe because it is funded already (a retry after a lost answer)
    if (await settleIfFunded(db, row.p.id, row.p.orderId as Hex, row.address, row.p.usd, null))
      return
    console.error(`wallet funding ${paymentId} refused: ${e.errorName}`)
  }
  await db.transaction((tx) => movePayment(tx, paymentId, "not_funded", { endedAt: new Date(now) }))
  await linkChanged(db, row.p.linkId, row.p.accountId)
}

/** If the order is held on chain as quoted, the payment is held and goes to fulfilment. */
async function settleIfFunded(
  db: Db,
  paymentId: string,
  orderId: Hex,
  payer: string,
  usd: bigint,
  txHash: Hex | null,
): Promise<boolean> {
  const [order] = await readOrders([orderId])
  if (!order || order.status === "none") return false
  if (order.amount !== usd || order.payer.toLowerCase() !== payer.toLowerCase()) {
    console.error(`order ${orderId} is on chain but not as quoted`)
    return false
  }
  const fundTx = txHash ?? (await fundTxOf(db, paymentId))
  const [p] = await db.transaction(async (tx) => [
    await applyChain(tx, paymentId, order.status, {
      ...(fundTx ? { fundTx } : {}),
      heldAt: new Date(),
      deliverBy: new Date(order.deliverBy * 1000),
    }),
  ])
  await enqueue(QUEUES.fulfil, { paymentId }, { singletonKey: paymentId })
  if (p) await linkChanged(db, p.linkId, p.accountId)
  return true
}

/** The funding transaction, from the relayer lane's own record of it. */
async function fundTxOf(db: Db, paymentId: string): Promise<Hex | null> {
  const [s] = await db
    .select({ hash: chainSend.hash })
    .from(chainSend)
    .where(
      and(
        eq(chainSend.subject, paymentId),
        eq(chainSend.purpose, "fund_wallet"),
        eq(chainSend.status, "mined"),
      ),
    )
    .limit(1)
  return (s?.hash as Hex | undefined) ?? null
}

async function linkChanged(db: Db, linkId: string | null, accountId: string) {
  if (linkId) await notify(db, topics.link(linkId))
  await notify(db, topics.account(accountId))
}

/** Every 15 s from the sweep: wallet fundings whose job may have been lost (a restart, a lost answer). */
export async function followWalletFunding(db: Db, now = Date.now()): Promise<void> {
  const waiting = await db
    .select({ id: payment.id })
    .from(payment)
    .where(
      and(
        eq(payment.status, "signing"),
        isNotNull(payment.authSig),
        gt(payment.createdAt, new Date(now - 2 * LINK_QUOTE_TTL_MS)),
      ),
    )
  for (const w of waiting) {
    await enqueue(QUEUES.relay, { kind: "fund-wallet", id: w.id }, { singletonKey: `fund:${w.id}` })
  }
}

/** The asker's and payer's view of who may see a payment's token (D-S04-5). */
export async function linkEntitled(
  db: Db,
  p: { linkId: string | null; payerDeviceId: string | null; accountId: string },
  actor: Actor,
): Promise<boolean> {
  if (actor.viewer && actor.viewer.accountId === p.accountId) return true
  if (actor.device && p.payerDeviceId === actor.device.id) return true
  if (!p.linkId) return false
  const [link] = await db.select().from(payLink).where(eq(payLink.id, p.linkId))
  return link ? isOwner(link, actor) || (await stickerOwner(db, link, actor)) : false
}

/**
 * The price `/p` shows now, from the link's own bill, with the name checked again (D-S04-6): a different name than
 * the asker saw stops the page, and a check that can't be made refuses on a public page (Codex #12).
 */
export async function linkPreview(
  db: Db,
  id: string,
  viewer: Viewer | null,
  now = Date.now(),
): Promise<{ kind: "preview"; preview: Preview } | BillProblem | null> {
  const found = await load(db, id)
  if (!found) return null
  const { link, row } = found
  const state = stateOf(link, row?.p.status ?? null, now)
  if (state === "cancelled") return condition("link-cancelled")
  if (state === "replaced") return condition("link-replaced", { newId: link.replacedBy ?? "" })
  if (state === "expired") return condition("link-expired", { asker: link.askedBy })
  if (state === "paid") return condition("link-paid")
  const r = await makePreview(db, link.ask as BillAsk, viewer?.accountId ?? null, now)
  if (r.kind !== "preview") return r
  if (link.verifiedName && !sameName(r.preview.verifiedName, link.verifiedName)) {
    return condition("name-changed", { asker: link.askedBy })
  }
  return r
}
