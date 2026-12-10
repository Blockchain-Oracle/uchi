/**
 * Invoices (acceptance/S06b.md D-S06b-1 … D-S06b-9): a draft, signed with one Face ID as ERC-7739 nested typed data;
 * the public page checks the snapshot, the id and the signature on Aevum; a wallet pays with one tUSD8 authorization
 * the relayer sends, an Uchi account with one Face ID operation; the issuer cancels with Face ID; a corrected copy
 * is published by the relayer and cancels the old one in the same transaction. Paid-once, cancel and the issuer's
 * signature are the contract's (`Invoices`); this file keeps the app's record in step and never decides them.
 */
import { randomBytes } from "node:crypto"
import type {
  AssertionJSON,
  InvoiceListRow,
  InvoiceOpPrepared,
  InvoiceOpResult,
  InvoicePaper,
  InvoicePublicView,
  InvoiceSenderView,
  InvoiceSignPrepared,
  InvoiceSignResult,
  InvoicesTab,
  InvoicesView,
  InvoiceWalletPrepared,
} from "@uchi/api"
import {
  addresses,
  billAccountFactoryAbi,
  type ChainInvoice,
  challengeFromHash,
  encodePasskeySignature,
  fromBrowserAssertion,
  invoiceArg,
  invoiceIdOf,
  invoiceSignature,
  invoiceSigningHash,
  invoicesAbi,
  type RpcUserOp,
  verifyPasskeySignature,
} from "@uchi/chain"
import {
  AEVUM_EXPLORER_URL,
  ALARM_FLOORS,
  INVOICE_CLIENT_EMAILS_PER_DAY,
  INVOICE_ID_ALPHABET,
  INVOICE_ID_LENGTH,
  INVOICE_LEASE_MS,
  INVOICE_REMINDER_GAP_MS,
  PASSKEY_TIMEOUT_MS,
  SPONSORED_OPS_PER_ACCOUNT_PER_DAY,
  SPONSORED_OPS_PER_DAY,
  WALLET_SEND_MARGIN_MS,
} from "@uchi/config"
import {
  type ConditionId,
  canonicalSnapshot,
  checkInvoice,
  daysOverdue,
  dueAtOf,
  dueDateOf,
  formatUsd,
  type InvoiceForm,
  type InvoiceSnapshot,
  invoiceNumber,
  invoiceState,
  lagosDate,
  parseSnapshot,
  parseUsd,
  reminderPlan,
  snapshotAddsUp,
} from "@uchi/core"
import {
  account,
  type Db,
  email,
  emailAddress,
  type InvoiceDraft,
  invoice,
  invoiceChainEvent,
  invoiceEvent,
  invoiceReminder,
  userOp,
} from "@uchi/db"
import { localeTag } from "@uchi/i18n"
import { and, desc, eq, gt, gte, inArray, isNotNull, lte, ne, or, sql } from "drizzle-orm"
import {
  type Address,
  erc20Abi,
  getAddress,
  type Hex,
  keccak256,
  stringToBytes,
  zeroHash,
} from "viem"
import type { z } from "zod"
import { passkeysOf, type Viewer } from "./auth.ts"
import {
  aevumStoppedSince,
  BundlerError,
  balanceOf,
  bundler,
  getUserOpReceipt,
  hasCode,
  headBlock,
  paymasterDeposit,
  publicClient,
} from "./chain.ts"
import type { Device } from "./device.ts"
import { confirmedFor, queueEmail } from "./email-queue.ts"
import { env } from "./env.ts"
import { inboxView, payerBehind } from "./invoice-inbox.ts"
import { enqueue, QUEUES } from "./jobs.ts"
import { LaneBusy, Refused, send } from "./lanes.ts"
import { RECEIVE_TYPES, tokenDomain } from "./links.ts"
import { addNotice } from "./notices.ts"
import { notify, topics } from "./notify.ts"
import { buildOperation, dropStaleOperations } from "./pay.ts"

export type InvoiceRow = typeof invoice.$inferSelect
type Actor = { viewer: Viewer | null; device: Device | null }
type Condition = { kind: "condition"; id: ConditionId; values: Record<string, string> }
const condition = (id: ConditionId, values: Record<string, string | number> = {}): Condition => ({
  kind: "condition",
  id,
  values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)])),
})

const DAY_MS = 86_400_000

// ------------------------------------------------------------------ ids and shapes

/** A fresh public address: 6 characters with no look-alikes (32⁶ ≈ 1 billion). */
export function newInvoiceId(): string {
  const bytes = randomBytes(INVOICE_ID_LENGTH)
  return [...bytes].map((b) => INVOICE_ID_ALPHABET[b % INVOICE_ID_ALPHABET.length]).join("")
}

export const isInvoiceId = (id: string) =>
  new RegExp(`^[${INVOICE_ID_ALPHABET}]{${INVOICE_ID_LENGTH}}$`).test(id)

/** The draft as the form and the checks read it (prices back to bigint). */
export function formOf(d: InvoiceDraft): InvoiceForm {
  return {
    from: d.from,
    client: d.client,
    lines: d.lines.map((l) => ({
      description: l.description,
      quantity: l.quantity,
      unitPrice: BigInt(l.unitPrice || "0"),
    })),
    due: d.due,
    note: d.note,
    reminders: d.reminders,
  }
}

/** The typed data the issuer signed, from the row (null for a draft that was never prepared). */
export function chainInvoiceOf(r: InvoiceRow): ChainInvoice | null {
  if (!r.issuer || r.amount === null || !r.contentHash || !r.issuedAt || !r.dueAt) return null
  if (r.epoch === null || !r.salt) return null
  return {
    issuer: getAddress(r.issuer),
    amount: r.amount,
    contentHash: r.contentHash as Hex,
    issuedAt: Math.floor(r.issuedAt.getTime() / 1000),
    dueAt: Math.floor(r.dueAt.getTime() / 1000),
    replaces: (r.replaces ?? zeroHash) as Hex,
    epoch: r.epoch,
    salt: r.salt as Hex,
  }
}

function paperOfSnapshot(s: InvoiceSnapshot): InvoicePaper {
  return {
    number: s.number,
    issuer: s.issuer,
    from: s.from,
    to: s.to,
    lines: s.lines.map((l) => ({
      ...l,
      amount: (BigInt(l.quantity) * BigInt(l.unitPrice)).toString(),
    })),
    total: s.total,
    issued: s.issued,
    due: s.due,
    note: s.note,
  }
}

export function paperOfDraft(d: InvoiceDraft, issuer: string, today: string): InvoicePaper {
  const f = formOf(d)
  const lines = f.lines.map((l) => ({
    description: l.description.trim(),
    quantity: l.quantity,
    unitPrice: l.unitPrice.toString(),
    amount: (BigInt(l.quantity) * l.unitPrice).toString(),
  }))
  return {
    number: null,
    issuer: issuer.toLowerCase(),
    from: {
      name: d.from.name.trim(),
      business: (d.from.business ?? "").trim(),
      address: (d.from.address ?? "").trim(),
    },
    to: { name: d.client.name.trim(), address: (d.client.address ?? "").trim() },
    lines,
    total: lines.reduce((s, l) => s + BigInt(l.amount), 0n).toString(),
    issued: null,
    due: dueDateOf(d.due, today) ?? today,
    note: (d.note ?? "").trim(),
  }
}

/** The first word of a name, for "Signed with Bisi's passkey" (never a pronoun). */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

/** j•••@northwind.de */
export function maskEmail(address: string): string {
  const [user, domain] = address.split("@")
  if (!user || !domain) return address
  return `${user[0]}•••@${domain}`
}

// ------------------------------------------------------------------ drafts

async function owned(db: Db, viewer: Viewer, id: string): Promise<InvoiceRow | null> {
  if (!isInvoiceId(id)) return null
  const [r] = await db
    .select()
    .from(invoice)
    .where(and(eq(invoice.id, id), eq(invoice.accountId, viewer.accountId)))
  return r ?? null
}

/** Saves a draft (new, or an edit of one not yet signed). A corrected copy names the invoice it replaces. */
export async function saveDraft(
  db: Db,
  viewer: Viewer,
  ask: { id?: string; draft: InvoiceDraft; replacesId?: string; draftedBy?: string },
): Promise<InvoiceRow | null> {
  const clientEmail = ask.draft.client.email?.trim().toLowerCase() || null
  const draft: InvoiceDraft = {
    ...ask.draft,
    client: { ...ask.draft.client, email: clientEmail ?? undefined },
    reminders: Boolean(ask.draft.reminders && clientEmail),
  }
  if (ask.id) {
    const [r] = await db
      .update(invoice)
      .set({ draft, clientEmail, updatedAt: new Date() })
      .where(
        and(
          eq(invoice.id, ask.id),
          eq(invoice.accountId, viewer.accountId),
          eq(invoice.status, "draft"),
        ),
      )
      .returning()
    return r ?? null
  }
  let replacesId: string | null = null
  if (ask.replacesId) {
    const old = await owned(db, viewer, ask.replacesId)
    if (old?.status === "open") replacesId = old.id
  }
  for (let i = 0; i < 5; i++) {
    const [r] = await db
      .insert(invoice)
      .values({
        id: newInvoiceId(),
        accountId: viewer.accountId,
        draft,
        clientEmail,
        replacesId,
        draftedBy: ask.draftedBy ?? null,
      })
      .onConflictDoNothing()
      .returning()
    if (r) return r
  }
  throw new Error("no free invoice id")
}

/** A draft is deleted outright: it was never signed and never public. */
export async function deleteDraft(db: Db, viewer: Viewer, id: string): Promise<boolean> {
  const gone = await db
    .delete(invoice)
    .where(
      and(eq(invoice.id, id), eq(invoice.accountId, viewer.accountId), eq(invoice.status, "draft")),
    )
    .returning({ id: invoice.id })
  return gone.length > 0
}

/** The draft a duplicate or a corrected copy starts from: the same paper, a fresh due date. */
export async function duplicateOf(
  db: Db,
  viewer: Viewer,
  id: string,
  correct: boolean,
): Promise<InvoiceRow | null> {
  const r = await owned(db, viewer, id)
  if (!r) return null
  return saveDraft(db, viewer, {
    draft: r.draft,
    ...(correct && r.status === "open" ? { replacesId: r.id } : {}),
  })
}

// ------------------------------------------------------------------ signing

/**
 * Fixes what the passkey will sign: the number (the account's next, without gaps), the snapshot, the dates, the
 * account's epoch and a salt. Nothing is final until the signature comes back.
 */
export async function prepareSign(
  db: Db,
  viewer: Viewer,
  id: string,
  now = Date.now(),
): Promise<InvoiceSignPrepared | null> {
  const r = await owned(db, viewer, id)
  if (r?.status !== "draft") return null
  const [acct] = await db.select().from(account).where(eq(account.id, viewer.accountId))
  if (!acct || acct.deletingAt) return null
  const keys = await passkeysOf(db, viewer.accountId)
  if (!keys.length) return condition("session-expired")
  const today = lagosDate(now)
  const form = formOf(r.draft)
  const errors = checkInvoice(form, today)
  if (errors.length) return { kind: "invalid", errors }
  const due = dueDateOf(form.due, today) as string
  const [top] = await db
    .select({ n: sql<number>`coalesce(max(${invoice.number}), 0)::int` })
    .from(invoice)
    .where(and(eq(invoice.accountId, viewer.accountId), ne(invoice.status, "draft")))
  const number = (top?.n ?? 0) + 1
  const snapshot = canonicalSnapshot({
    number,
    issuer: viewer.address,
    form,
    issued: today,
    due,
  })
  let replaces: Hex = zeroHash
  if (r.replacesId) {
    const old = await owned(db, viewer, r.replacesId)
    if (old?.status === "open" && old.chainId) replaces = old.chainId as Hex
  }
  const epoch = await publicClient().readContract({
    address: addresses.invoices,
    abi: invoicesAbi,
    functionName: "epochOf",
    args: [viewer.address],
  })
  const salt = `0x${randomBytes(32).toString("hex")}` as Hex
  const chainInv: ChainInvoice = {
    issuer: getAddress(viewer.address),
    amount: form.lines.reduce((s, l) => s + BigInt(l.quantity) * l.unitPrice, 0n),
    contentHash: keccak256(stringToBytes(snapshot)),
    issuedAt: Math.floor(now / 1000),
    dueAt: dueAtOf(due),
    replaces,
    epoch,
    salt,
  }
  await db
    .update(invoice)
    .set({
      number,
      snapshot,
      chainId: invoiceIdOf(chainInv),
      issuer: viewer.address.toLowerCase(),
      amount: chainInv.amount,
      contentHash: chainInv.contentHash,
      issuedAt: new Date(chainInv.issuedAt * 1000),
      dueAt: new Date(chainInv.dueAt * 1000),
      dueDate: due,
      replaces: replaces === zeroHash ? null : replaces,
      epoch,
      salt,
      updatedAt: new Date(now),
    })
    .where(and(eq(invoice.id, id), eq(invoice.status, "draft")))
  return {
    kind: "ready",
    challenge: challengeFromHash(invoiceSigningHash(chainInv)),
    credentialIds: keys.map((k) => k.credentialId),
    rpId: env.rpId(),
    expiresAt: new Date(now + PASSKEY_TIMEOUT_MS).toISOString(),
    number: invoiceNumber(number),
  }
}

/**
 * The passkey's signature: checked here exactly as the account will check it, then on Aevum when the account has
 * code. The invoice opens, its reminders are planned, the client is emailed; an account with no code yet is created
 * by our relayer, and a corrected copy is published (which cancels the old one on chain).
 */
export async function submitSign(
  db: Db,
  viewer: Viewer,
  id: string,
  assertion: z.infer<typeof AssertionJSON>,
  now = Date.now(),
): Promise<InvoiceSignResult> {
  const r = await owned(db, viewer, id)
  if (!r) return { kind: "refused", reason: "not-prepared" }
  if (r.status !== "draft") return { kind: "signed", id }
  const inv = chainInvoiceOf(r)
  if (!inv || !r.snapshot || !r.issuedAt || now - r.issuedAt.getTime() > 10 * 60_000)
    return { kind: "refused", reason: "not-prepared" }
  const keys = await passkeysOf(db, viewer.accountId)
  const key = keys.find((k) => k.credentialId === assertion.id)
  if (!key) return { kind: "refused", reason: "signature" }
  const pub = { qx: key.qx as Hex, qy: key.qy as Hex }
  const a = fromBrowserAssertion(assertion.response)
  if (!verifyPasskeySignature(pub, invoiceSigningHash(inv), a, { origin: env.appOrigin() }))
    return { kind: "refused", reason: "signature" }
  const signature = invoiceSignature(inv, encodePasskeySignature(pub, a))
  const deployed = await hasCode(inv.issuer)
  if (deployed) {
    const [, signed, status] = await publicClient().readContract({
      address: addresses.invoices,
      abi: invoicesAbi,
      functionName: "check",
      args: [invoiceArg(inv), signature],
    })
    if (!signed || status !== 0) return { kind: "refused", reason: "chain" }
  }
  const clientEmail = r.clientEmail
  const remindersOn = Boolean(r.draft.reminders && clientEmail)
  try {
    await db.transaction(async (tx) => {
      const [opened] = await tx
        .update(invoice)
        .set({ status: "open", signature, remindersOn, updatedAt: new Date(now) })
        .where(and(eq(invoice.id, id), eq(invoice.status, "draft")))
        .returning()
      if (!opened) return
      await tx
        .insert(invoiceEvent)
        .values({ invoiceId: id, kind: "signed", dedupe: `signed:${id}`, at: new Date(now) })
      if (remindersOn && r.dueDate) {
        const plan = reminderPlan(now, r.dueDate, r.draft.due.kind)
        if (plan.length)
          await tx
            .insert(invoiceReminder)
            .values(plan.map((t) => ({ invoiceId: id, dueAt: new Date(t) })))
      }
      if (clientEmail)
        await queueClientEmail(tx, r, viewer, "invoice-sent", `invoice-sent:${id}`, now)
      if (r.replacesId)
        await tx
          .update(invoice)
          .set({ replacedById: id, updatedAt: new Date(now) })
          .where(and(eq(invoice.id, r.replacesId), eq(invoice.accountId, viewer.accountId)))
    })
  } catch (e) {
    const code = String(
      (e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code,
    )
    // another tab signed an invoice with this number first: prepare again for the next one
    if (code === "23505") return condition("another-tab")
    throw e
  }
  if (!deployed)
    await enqueue(QUEUES.relay, { kind: "invoice-account", id }, { singletonKey: `acct:${id}` })
  if (r.replaces)
    await enqueue(QUEUES.relay, { kind: "invoice-publish", id }, { singletonKey: `pub:${id}` })
  await notify(db, topics.account(viewer.accountId))
  return { kind: "signed", id }
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

/** The client's address for this invoice (no confirmation: the sender typed it), and the email, within limits. */
async function queueClientEmail(
  tx: Tx | Db,
  r: InvoiceRow,
  viewer: Pick<Viewer, "accountId">,
  kind: "invoice-sent" | "invoice-reminder",
  dedupe: string,
  now: number,
): Promise<boolean> {
  if (!r.clientEmail) return false
  // a sender's emails to clients in the last 24 h, across every invoice
  const [n] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(email)
    .innerJoin(emailAddress, eq(emailAddress.id, email.addressId))
    .innerJoin(invoice, eq(invoice.id, emailAddress.invoiceId))
    .where(
      and(
        eq(invoice.accountId, viewer.accountId),
        inArray(email.kind, ["invoice-sent", "invoice-reminder"]),
        gt(email.createdAt, new Date(now - DAY_MS)),
      ),
    )
  if ((n?.n ?? 0) >= INVOICE_CLIENT_EMAILS_PER_DAY) return false
  let [addr] = await tx
    .select()
    .from(emailAddress)
    .where(and(eq(emailAddress.invoiceId, r.id), eq(emailAddress.address, r.clientEmail)))
  if (!addr) {
    ;[addr] = await tx
      .insert(emailAddress)
      .values({
        address: r.clientEmail,
        invoiceId: r.id,
        confirmHash: `invoice:${r.id}:${randomBytes(8).toString("hex")}`,
      })
      .returning()
  }
  if (!addr || addr.removedAt) return false
  await queueEmail(tx, { addressId: addr.id, kind, ref: r.id, dedupe })
  await tx
    .insert(invoiceEvent)
    .values({
      invoiceId: r.id,
      kind: kind === "invoice-sent" ? "emailed" : "reminder",
      values: { to: maskEmail(r.clientEmail) },
      dedupe: `ev:${dedupe}`,
      at: new Date(now),
    })
    .onConflictDoNothing()
  return true
}

// ------------------------------------------------------------------ reading

export type SignatureState = "valid" | "invalid" | "pending"
export type InvoiceChainStatus = "open" | "paid" | "cancelled" | "stale"
const CHAIN_STATUS: InvoiceChainStatus[] = ["open", "paid", "cancelled", "stale"]

/**
 * Is what we show exactly what was signed? The snapshot's bytes give the content hash, the fields give the id, and
 * the id is what the issuer's account signed: checked on Aevum. A paid invoice's proof is its mined payment (the
 * contract checked the signature then), so removing a device later never turns a receipt "invalid".
 */
export async function verifyInvoice(r: InvoiceRow): Promise<{
  signature: SignatureState
  chain: InvoiceChainStatus | null
  snapshot: InvoiceSnapshot | null
}> {
  const inv = chainInvoiceOf(r)
  const snapshot = r.snapshot ? parseSnapshot(r.snapshot) : null
  if (!inv || !snapshot || !r.signature || !r.chainId)
    return { signature: "invalid", chain: null, snapshot }
  const intact =
    snapshotAddsUp(snapshot) &&
    snapshot.total === inv.amount.toString() &&
    snapshot.issuer === inv.issuer.toLowerCase() &&
    keccak256(stringToBytes(r.snapshot as string)) === inv.contentHash &&
    invoiceIdOf(inv) === r.chainId
  if (!intact) return { signature: "invalid", chain: null, snapshot }
  if (!(await hasCode(inv.issuer).catch(() => false)))
    return { signature: r.status === "paid" ? "valid" : "pending", chain: null, snapshot }
  try {
    const [, signed, status] = await publicClient().readContract({
      address: addresses.invoices,
      abi: invoicesAbi,
      functionName: "check",
      args: [invoiceArg(inv), r.signature as Hex],
    })
    const chain = CHAIN_STATUS[status] ?? "open"
    return { signature: signed || chain === "paid" ? "valid" : "invalid", chain, snapshot }
  } catch {
    return { signature: "pending", chain: null, snapshot }
  }
}

/** `/i/<id>` for anyone with the link; null for a draft (a draft has no public page) or an unknown id. */
export async function viewInvoice(
  db: Db,
  id: string,
  actor: Actor,
  now = Date.now(),
  /** Off for a print: printing the PDF isn't the client opening the invoice. */
  record = true,
): Promise<InvoicePublicView | null> {
  if (!isInvoiceId(id)) return null
  const [r] = await db.select().from(invoice).where(eq(invoice.id, id))
  if (!r || r.status === "draft") return null
  const own = actor.viewer?.accountId === r.accountId
  // a deleted account's invoices stay as tombstones: cancelled, nothing private kept
  if (!r.snapshot) {
    return {
      id,
      state: "cancelled",
      signature: "valid",
      paper: null,
      amount: (r.amount ?? 0n).toString(),
      sender: { name: "", first: "", address: r.issuer ?? "" },
      dueAt: null,
      daysOverdue: 0,
      own: false,
      paidBefore: false,
      leaseMine: false,
      paid: null,
      cancelled: { at: r.cancelledAt?.toISOString() ?? null, replacedBy: null },
      refunded: null,
      transfer: null,
    }
  }
  const v = await verifyInvoice(r)
  // the chain moved ahead of our record (a payment the reconcile hasn't applied yet): show the chain's truth
  if (r.status === "open" && v.chain && v.chain !== "open")
    await enqueue(QUEUES.sweep, {}, { singletonKey: "sweep" }).catch(() => undefined)
  if (record && !own && !r.openedAt && r.status === "open") await markOpened(db, r, now)
  const snap = v.snapshot
  const name = snap?.from.name ?? ""
  let replacedBy: { id: string; number: string | null } | null = null
  if (r.replacedById) {
    const [n] = await db
      .select({ id: invoice.id, number: invoice.number, status: invoice.status })
      .from(invoice)
      .where(eq(invoice.id, r.replacedById))
    if (n && n.status !== "draft")
      replacedBy = { id: n.id, number: n.number ? invoiceNumber(n.number) : null }
  }
  const holder = leaseHolderOf(actor)
  const status =
    r.status === "open" && v.chain === "paid"
      ? "paid"
      : r.status === "open" && (v.chain === "cancelled" || v.chain === "stale")
        ? "cancelled"
        : r.status
  const state = invoiceState({ status, dueAt: r.dueAt, leaseUntil: r.leaseUntil }, now)
  const me = actor.viewer?.address.toLowerCase() ?? null
  const paidBefore = me
    ? (
        await db
          .select({ id: invoice.id })
          .from(invoice)
          .where(and(eq(invoice.issuer, r.issuer ?? ""), eq(invoice.payer, me), ne(invoice.id, id)))
          .limit(1)
      ).length > 0
    : false
  return {
    id,
    state,
    signature: v.signature,
    paper: snap ? paperOfSnapshot(snap) : null,
    amount: (r.amount ?? 0n).toString(),
    sender: { name, first: firstName(name), address: r.issuer ?? "" },
    dueAt: r.dueAt?.toISOString() ?? null,
    daysOverdue: r.dueAt ? daysOverdue(r.dueAt, now) : 0,
    own,
    paidBefore,
    leaseMine: Boolean(
      holder && r.leaseHolder === holder && r.leaseUntil && r.leaseUntil.getTime() > now,
    ),
    paid:
      r.paidAt && r.payer
        ? {
            at: r.paidAt.toISOString(),
            payer: r.payer,
            tx: r.paidTx,
            byAccount: Boolean(r.payerAccountId),
          }
        : null,
    cancelled:
      status === "cancelled" ? { at: r.cancelledAt?.toISOString() ?? null, replacedBy } : null,
    refunded:
      r.refundedAt && r.refundTx ? { at: r.refundedAt.toISOString(), tx: r.refundTx } : null,
    transfer: v.signature === "valid" && status === "open" ? await inboxView(r.chainId) : null,
  }
}

async function markOpened(db: Db, r: InvoiceRow, now: number) {
  const [first] = await db
    .update(invoice)
    .set({ openedAt: new Date(now) })
    .where(and(eq(invoice.id, r.id), sql`${invoice.openedAt} is null`))
    .returning({ id: invoice.id })
  if (!first) return
  await db
    .insert(invoiceEvent)
    .values({ invoiceId: r.id, kind: "opened", dedupe: `opened:${r.id}`, at: new Date(now) })
    .onConflictDoNothing()
  const snap = r.snapshot ? parseSnapshot(r.snapshot) : null
  await addNotice(db, r.accountId, {
    kind: "invoice-opened",
    values: { client: snap?.to.name ?? "", number: snap?.number ?? "" },
    href: `/invoices/${r.id}`,
    dedupe: `invoice-opened:${r.id}`,
  })
  await notify(db, topics.account(r.accountId))
}

const leaseHolderOf = (actor: Actor) =>
  actor.viewer
    ? `account:${actor.viewer.accountId}`
    : actor.device
      ? `device:${actor.device.id}`
      : null

// ------------------------------------------------------------------ the sender's list and page

export async function myInvoices(db: Db, viewer: Viewer, now = Date.now()): Promise<InvoicesView> {
  const rows = await db
    .select()
    .from(invoice)
    .where(and(eq(invoice.accountId, viewer.accountId), isNotNull(invoice.draft)))
    .orderBy(desc(invoice.createdAt))
    .limit(500)
  const list: InvoiceListRow[] = rows
    .filter((r) => r.snapshot || r.status === "draft")
    .map((r) => {
      const draftPaper =
        r.status === "draft" ? paperOfDraft(r.draft, viewer.address, lagosDate(now)) : null
      const snap = r.snapshot ? parseSnapshot(r.snapshot) : null
      return {
        id: r.id,
        number: r.number && r.status !== "draft" ? invoiceNumber(r.number) : null,
        client: snap?.to.name ?? draftPaper?.to.name ?? "",
        state: invoiceState(r, now),
        amount: (r.amount ?? BigInt(draftPaper?.total ?? "0")).toString(),
        due: r.dueDate ?? draftPaper?.due ?? null,
        openedAt: r.openedAt?.toISOString() ?? null,
        paidAt: r.paidAt?.toISOString() ?? null,
        draftedBy: r.draftedBy,
        createdAt: r.createdAt.toISOString(),
      }
    })
  const monthStart = `${lagosDate(now).slice(0, 7)}-01`
  const sum = (xs: InvoiceListRow[]) => xs.reduce((s, x) => s + BigInt(x.amount), 0n).toString()
  const owed = list.filter((x) => ["open", "overdue", "paying"].includes(x.state))
  const overdue = list.filter((x) => x.state === "overdue")
  const paidMonth = list.filter(
    (x) => x.state === "paid" && x.paidAt && lagosDate(Date.parse(x.paidAt)) >= monthStart,
  )
  const counts: Record<InvoicesTab, number> = {
    all: list.length,
    open: list.filter((x) => x.state === "open" || x.state === "paying").length,
    overdue: overdue.length,
    // money that stayed: a given-back invoice is listed under All only, so the Paid tab and its tile agree
    paid: list.filter((x) => x.state === "paid").length,
    drafts: list.filter((x) => x.state === "draft").length,
    cancelled: list.filter((x) => x.state === "cancelled").length,
  }
  const last = rows.find((r) => r.status !== "draft" && r.snapshot && r.draft?.from.name)?.draft
    ?.from
  return {
    rows: list,
    counts,
    lastFrom: last
      ? { name: last.name, business: last.business ?? "", address: last.address ?? "" }
      : null,
    owed: { total: sum(owed), count: owed.length },
    overdue: { total: sum(overdue), count: overdue.length },
    paidThisMonth: { total: sum(paidMonth), count: paidMonth.length },
  }
}

/** The sender's own page: the public view plus the timeline, the email, reminders and what's next. */
export async function senderInvoice(
  db: Db,
  viewer: Viewer,
  id: string,
  now = Date.now(),
): Promise<InvoiceSenderView | null> {
  const r = await owned(db, viewer, id)
  if (!r) return null
  const events = await db
    .select()
    .from(invoiceEvent)
    .where(eq(invoiceEvent.invoiceId, id))
    .orderBy(invoiceEvent.at)
  const reminders = await db
    .select()
    .from(invoiceReminder)
    .where(eq(invoiceReminder.invoiceId, id))
    .orderBy(invoiceReminder.dueAt)
  const lastSent = reminders
    .filter((x) => x.status === "sent" && x.sentAt)
    .map((x) => x.sentAt?.getTime() ?? 0)
    .sort((a, b) => b - a)[0]
  const next = reminders.find((x) => x.status === "planned")
  // the client pressed "Stop emails about this invoice" in one of its emails
  const [stopped] = r.clientEmail
    ? await db
        .select({ at: emailAddress.removedAt })
        .from(emailAddress)
        .where(and(eq(emailAddress.invoiceId, id), eq(emailAddress.address, r.clientEmail)))
    : []
  const clientStopped = Boolean(stopped?.at)
  const view =
    r.status === "draft" ? null : await viewInvoice(db, id, { viewer, device: null }, now)
  let replaces: { id: string; number: string | null } | null = null
  if (r.replacesId) {
    const [o] = await db
      .select({ id: invoice.id, number: invoice.number })
      .from(invoice)
      .where(eq(invoice.id, r.replacesId))
    if (o) replaces = { id: o.id, number: o.number ? invoiceNumber(o.number) : null }
  }
  return {
    id,
    status: r.status,
    draft: r.draft,
    draftedBy: r.draftedBy,
    view,
    draftPaper: r.status === "draft" ? paperOfDraft(r.draft, viewer.address, lagosDate(now)) : null,
    clientEmail: r.clientEmail,
    clientStopped,
    remindersOn: r.remindersOn,
    timeline: events.map((e) => ({ kind: e.kind, at: e.at.toISOString(), values: e.values })),
    nextReminder: r.remindersOn && next ? next.dueAt.toISOString() : null,
    lastReminder: lastSent ? new Date(lastSent).toISOString() : null,
    remindToday: Boolean(lastSent && now - lastSent < INVOICE_REMINDER_GAP_MS),
    replaces,
    leaseBlocksCancel: leaseBlocksCancel(r, now),
  }
}

/** A payer's lease blocks Cancel only once their signature is in (D-S06b-9 via Codex's second pass, #9). */
const leaseBlocksCancel = (r: InvoiceRow, now: number) =>
  Boolean(r.leaseUntil && r.leaseUntil.getTime() > now && r.walletAuthSig)

// ------------------------------------------------------------------ paying from a wallet

/** Payable now? The conditions every way to pay shares, from fresh facts. */
async function payable(
  db: Db,
  id: string,
  payer: string,
  holder: string | null,
  now: number,
): Promise<{ r: InvoiceRow; inv: ChainInvoice } | Condition | null> {
  const [r] = await db.select().from(invoice).where(eq(invoice.id, id))
  if (!r || r.status === "draft" || !r.snapshot) return null
  const snap = parseSnapshot(r.snapshot)
  const name = snap?.from.name ?? ""
  if (r.status === "paid" || r.status === "refunded")
    return condition("invoice-paid", { date: dayMonth(r.paidAt ?? new Date(now)) })
  if (r.status === "cancelled") return condition("invoice-cancelled", { name: firstName(name) })
  const v = await verifyInvoice(r)
  if (v.signature !== "valid") return condition("invoice-signature-invalid")
  if (v.chain === "paid") return condition("invoice-paid", { date: dayMonth(new Date(now)) })
  if (v.chain === "cancelled" || v.chain === "stale")
    return condition("invoice-cancelled", { name: firstName(name) })
  if (payer.toLowerCase() === (r.issuer ?? "").toLowerCase()) return condition("invoice-own")
  if (r.leaseUntil && r.leaseUntil.getTime() > now && r.leaseHolder !== holder)
    return condition("invoice-being-paid")
  const inv = chainInvoiceOf(r)
  return inv ? { r, inv } : null
}

const dayMonth = (d: Date) =>
  new Intl.DateTimeFormat(localeTag(), {
    day: "numeric",
    month: "short",
    timeZone: "Africa/Lagos",
  }).format(d)

export async function prepareInvoiceWallet(
  db: Db,
  device: Device,
  id: string,
  address: Address,
  now = Date.now(),
): Promise<InvoiceWalletPrepared | null> {
  const from = getAddress(address)
  const holder = `wallet:${from.toLowerCase()}:${device.id}`
  const p = await payable(db, id, from, holder, now)
  if (!p || "kind" in p) return p
  const balance = await balanceOf(from)
  if (balance < p.inv.amount)
    return condition("invoice-wallet-short", {
      balance: formatUsd(balance),
      total: formatUsd(p.inv.amount),
    })
  const validBefore = Math.floor((now + INVOICE_LEASE_MS) / 1000)
  const [leased] = await db
    .update(invoice)
    .set({
      leaseHolder: holder,
      leaseUntil: new Date(validBefore * 1000),
      walletFrom: from.toLowerCase(),
      walletValidBefore: BigInt(validBefore),
      walletAuthSig: null,
      walletDeviceId: device.id,
      updatedAt: new Date(now),
    })
    .where(
      and(
        eq(invoice.id, id),
        eq(invoice.status, "open"),
        or(
          sql`${invoice.leaseUntil} is null`,
          lte(invoice.leaseUntil, new Date(now)),
          eq(invoice.leaseHolder, holder),
        ),
      ),
    )
    .returning({ id: invoice.id })
  if (!leased) return condition("invoice-being-paid")
  await notify(db, topics.invoice(id))
  const domain = await tokenDomain()
  return {
    kind: "ready",
    typedData: {
      domain,
      types: RECEIVE_TYPES as unknown as Record<string, { name: string; type: string }[]>,
      primaryType: "ReceiveWithAuthorization",
      message: {
        from,
        to: addresses.invoices,
        value: p.inv.amount.toString(),
        validAfter: "0",
        validBefore: String(validBefore),
        nonce: p.r.chainId as string,
      },
    },
    expiresAt: new Date(validBefore * 1000).toISOString(),
  }
}

/** The wallet's signature: checked (an EOA, or a contract wallet through ERC-1271), saved, then relayed. */
export async function submitInvoiceWallet(
  db: Db,
  device: Device,
  id: string,
  signature: Hex,
  now = Date.now(),
): Promise<{ kind: "sent" } | { kind: "refused" } | Condition | null> {
  const [r] = await db.select().from(invoice).where(eq(invoice.id, id))
  if (!r || r.walletDeviceId !== device.id || !r.walletFrom || !r.walletValidBefore) return null
  if (r.status !== "open") return { kind: "sent" }
  if (Number(r.walletValidBefore) * 1000 - now < WALLET_SEND_MARGIN_MS)
    return condition("quote-expired")
  const domain = await tokenDomain()
  const good = await publicClient()
    .verifyTypedData({
      address: getAddress(r.walletFrom),
      domain: { ...domain, chainId: BigInt(domain.chainId) },
      types: RECEIVE_TYPES,
      primaryType: "ReceiveWithAuthorization",
      message: {
        from: getAddress(r.walletFrom),
        to: addresses.invoices,
        value: r.amount ?? 0n,
        validAfter: 0n,
        validBefore: r.walletValidBefore,
        nonce: r.chainId as Hex,
      },
      signature,
    })
    .catch(() => false)
  if (!good) return { kind: "refused" }
  await db
    .update(invoice)
    .set({ walletAuthSig: signature, updatedAt: new Date(now) })
    .where(and(eq(invoice.id, id), eq(invoice.status, "open")))
  await enqueue(QUEUES.relay, { kind: "invoice-wallet", id }, { singletonKey: `inv:${id}` })
  await notify(db, topics.invoice(id))
  return { kind: "sent" }
}

/** The worker sends a wallet's payment on the relayer lane; the chain refuses a second one before it costs gas. */
export async function invoiceWalletWork(db: Db, id: string, now = Date.now()): Promise<void> {
  const [r] = await db.select().from(invoice).where(eq(invoice.id, id))
  if (r?.status !== "open" || !r.walletAuthSig || !r.walletFrom || !r.walletValidBefore) return
  const inv = chainInvoiceOf(r)
  if (!inv || !r.signature) return
  try {
    const sent = await send(
      db,
      "relayer",
      {
        to: addresses.invoices,
        abi: invoicesAbi,
        functionName: "payWithAuthorization",
        args: [
          invoiceArg(inv),
          r.signature as Hex,
          getAddress(r.walletFrom),
          r.walletValidBefore,
          r.walletAuthSig as Hex,
        ],
      },
      { purpose: "invoice_wallet", subject: id },
    )
    if (sent.status === "mined") {
      await settleInvoicePaid(db, id, {
        payer: r.walletFrom,
        payerAccountId: null,
        tx: sent.hash,
        at: new Date(now),
      })
      return
    }
  } catch (e) {
    if (e instanceof LaneBusy) throw e
    if (!(e instanceof Refused)) throw e
    console.error(`invoice ${id} wallet payment refused: ${e.errorName}`)
  }
  // refused or failed: whatever the chain says now is the truth (the reconcile applies a payment it sees)
  await db
    .update(invoice)
    .set({ leaseHolder: null, leaseUntil: null, walletAuthSig: null, updatedAt: new Date() })
    .where(and(eq(invoice.id, id), eq(invoice.status, "open")))
  await notify(db, topics.invoice(id))
}

/** Every 15 s from the sweep: wallet payments whose relay job may have been lost. */
export async function followInvoiceWallets(db: Db, now = Date.now()): Promise<void> {
  const waiting = await db
    .select({ id: invoice.id })
    .from(invoice)
    .where(
      and(
        eq(invoice.status, "open"),
        isNotNull(invoice.walletAuthSig),
        gt(invoice.leaseUntil, new Date(now)),
      ),
    )
  for (const w of waiting)
    await enqueue(
      QUEUES.relay,
      { kind: "invoice-wallet", id: w.id },
      { singletonKey: `inv:${w.id}` },
    )
}

// ------------------------------------------------------------------ Face ID: pay and cancel

async function sponsorship(db: Db, viewer: Viewer) {
  const since = new Date(new Date().setUTCHours(0, 0, 0, 0))
  const [mine, all, deposit] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(userOp)
      .where(
        and(
          eq(userOp.accountId, viewer.accountId),
          inArray(userOp.status, ["sending", "included", "failed"]),
          gt(userOp.createdAt, since),
        ),
      ),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(userOp)
      .where(
        and(inArray(userOp.status, ["sending", "included", "failed"]), gt(userOp.createdAt, since)),
      ),
    paymasterDeposit(),
  ])
  if (
    (mine[0]?.n ?? 0) >= SPONSORED_OPS_PER_ACCOUNT_PER_DAY ||
    (all[0]?.n ?? 0) >= SPONSORED_OPS_PER_DAY
  )
    return condition("sponsor-limit")
  if (deposit < ALARM_FLOORS.paymasterDepositWei) return condition("sponsor-low")
  return null
}

async function stageOp(
  db: Db,
  viewer: Viewer,
  purpose: "invoice-pay" | "invoice-cancel",
  id: string,
  calls: Parameters<typeof buildOperation>[2],
  amount: bigint | null,
  sendTo: string | null = null,
): Promise<InvoiceOpPrepared> {
  await dropStaleOperations(db, viewer.accountId)
  const keys = await passkeysOf(db, viewer.accountId)
  const key = keys[0]
  if (!key) return condition("session-expired")
  const live = await db
    .select({ hash: userOp.hash })
    .from(userOp)
    .where(
      and(eq(userOp.accountId, viewer.accountId), inArray(userOp.status, ["prepared", "sending"])),
    )
  if (live.length) return condition("another-tab")
  if (await aevumStoppedSince()) return condition("aevum-stopped")
  const blocked = await sponsorship(db, viewer)
  if (blocked) return blocked
  const deployed = await hasCode(viewer.address)
  const { op, hash } = await buildOperation(
    viewer.address,
    { qx: key.qx as Hex, qy: key.qy as Hex },
    calls,
    deployed ? null : { qx: key.qx as Hex, qy: key.qy as Hex, salt: BigInt(key.factorySalt) },
  )
  try {
    await db
      .insert(userOp)
      .values({ hash, accountId: viewer.accountId, purpose, subject: id, amount, sendTo, op })
  } catch (e) {
    const code = String(
      (e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code,
    )
    if (code === "23505") return condition("another-tab")
    throw e
  }
  return {
    kind: "ready",
    userOpHash: hash,
    challenge: challengeFromHash(hash),
    credentialIds: keys.map((k) => k.credentialId),
    rpId: env.rpId(),
    expiresAt: new Date(Date.now() + PASSKEY_TIMEOUT_MS).toISOString(),
  }
}

/** Pay with Face ID from an Uchi account: approve, then pay, in one operation (made with the account if new). */
export async function prepareInvoicePay(
  db: Db,
  viewer: Viewer,
  id: string,
  now = Date.now(),
): Promise<InvoiceOpPrepared | null> {
  const holder = `account:${viewer.accountId}`
  const p = await payable(db, id, viewer.address, holder, now)
  if (!p || "kind" in p) return p
  const balance = await balanceOf(viewer.address)
  if (balance < p.inv.amount)
    return condition("not-enough-dollars", {
      balance: formatUsd(balance),
      total: formatUsd(p.inv.amount),
    })
  const [leased] = await db
    .update(invoice)
    .set({
      leaseHolder: holder,
      leaseUntil: new Date(now + INVOICE_LEASE_MS),
      updatedAt: new Date(now),
    })
    .where(
      and(
        eq(invoice.id, id),
        eq(invoice.status, "open"),
        or(
          sql`${invoice.leaseUntil} is null`,
          lte(invoice.leaseUntil, new Date(now)),
          eq(invoice.leaseHolder, holder),
        ),
      ),
    )
    .returning({ id: invoice.id })
  if (!leased) return condition("invoice-being-paid")
  const staged = await stageOp(
    db,
    viewer,
    "invoice-pay",
    id,
    [
      {
        to: addresses.tusd8,
        abi: erc20Abi,
        functionName: "approve",
        args: [addresses.invoices, p.inv.amount],
      },
      {
        to: addresses.invoices,
        abi: invoicesAbi,
        functionName: "pay",
        args: [invoiceArg(p.inv), p.r.signature as Hex],
      },
    ],
    p.inv.amount,
    p.inv.issuer.toLowerCase(),
  )
  if (staged.kind !== "ready") await releaseLease(db, id, holder)
  await notify(db, topics.invoice(id))
  return staged
}

async function releaseLease(db: Db, id: string, holder: string) {
  await db
    .update(invoice)
    .set({ leaseHolder: null, leaseUntil: null })
    .where(and(eq(invoice.id, id), eq(invoice.leaseHolder, holder), eq(invoice.status, "open")))
}

/** Cancel with Face ID: `Invoices.cancel(id)` from the issuer's own account. Refused while a payer has signed. */
export async function prepareInvoiceCancel(
  db: Db,
  viewer: Viewer,
  id: string,
  now = Date.now(),
): Promise<InvoiceOpPrepared | null> {
  const r = await owned(db, viewer, id)
  if (r?.status !== "open" || !r.chainId) return null
  if (leaseBlocksCancel(r, now)) return condition("invoice-being-paid")
  const paying = await db
    .select({ hash: userOp.hash })
    .from(userOp)
    .where(
      and(eq(userOp.purpose, "invoice-pay"), eq(userOp.subject, id), eq(userOp.status, "sending")),
    )
  if (paying.length) return condition("invoice-being-paid")
  return stageOp(
    db,
    viewer,
    "invoice-cancel",
    id,
    [
      {
        to: addresses.invoices,
        abi: invoicesAbi,
        functionName: "cancel",
        args: [r.chainId as Hex],
      },
    ],
    null,
  )
}

/** The signed operation (pay or cancel): checked, sent, followed for up to 20 s; the sweep follows the rest. */
export async function submitInvoiceOp(
  db: Db,
  viewer: Viewer,
  hash: Hex,
  assertion: z.infer<typeof AssertionJSON>,
): Promise<InvoiceOpResult> {
  const [row] = await db
    .select()
    .from(userOp)
    .where(
      and(
        eq(userOp.hash, hash),
        eq(userOp.accountId, viewer.accountId),
        inArray(userOp.purpose, ["invoice-pay", "invoice-cancel"]),
      ),
    )
  if (!row) return { kind: "refused", reason: "not-prepared" }
  if (row.status === "abandoned") return { kind: "refused", reason: "not-prepared" }
  if (row.status !== "prepared") return opView(row)
  const keys = await passkeysOf(db, viewer.accountId)
  const key = keys.find((k) => k.credentialId === assertion.id)
  if (!key) return { kind: "refused", reason: "signature" }
  const a = fromBrowserAssertion(assertion.response)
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
    .returning()
  if (!claimed) return opView(row)
  try {
    await bundler<Hex>("eth_sendUserOperation", [op, addresses.entryPoint])
  } catch (e) {
    if (e instanceof BundlerError) {
      await settleInvoiceOp(db, hash, { success: false, txHash: "" })
      console.error(`bundler refused invoice op ${hash}: ${e.message}`)
      return { kind: "refused", reason: "bundler" }
    }
  }
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const rc = await getUserOpReceipt(hash).catch(() => null)
    if (rc) {
      await settleInvoiceOp(db, hash, { success: rc.success, txHash: rc.receipt.transactionHash })
      break
    }
    await new Promise((res) => setTimeout(res, 1_000))
  }
  const [after] = await db.select().from(userOp).where(eq(userOp.hash, hash))
  return opView(after ?? claimed)
}

function opView(row: typeof userOp.$inferSelect): InvoiceOpResult {
  return {
    kind: "sent",
    status:
      row.status === "included" && row.success
        ? "done"
        : row.status === "failed" || (row.status === "included" && !row.success)
          ? "failed"
          : "sending",
    tx: row.txHash,
  }
}

/** Face ID closed: the waiting operation is dropped, and the payer's hold with it. */
export async function cancelInvoiceOp(db: Db, viewer: Viewer, hash: Hex): Promise<boolean> {
  const dropped = await db
    .update(userOp)
    .set({ status: "abandoned", endedAt: new Date() })
    .where(
      and(
        eq(userOp.hash, hash),
        eq(userOp.accountId, viewer.accountId),
        inArray(userOp.purpose, ["invoice-pay", "invoice-cancel"]),
        eq(userOp.status, "prepared"),
      ),
    )
    .returning({ subject: userOp.subject, purpose: userOp.purpose })
  const d = dropped[0]
  if (d?.subject && d.purpose === "invoice-pay") {
    await releaseLease(db, d.subject, `account:${viewer.accountId}`)
    await notify(db, topics.invoice(d.subject))
  }
  return dropped.length > 0
}

/** A pay or cancel operation's outcome (here or from the sweep). */
export async function settleInvoiceOp(
  db: Db,
  hash: string,
  outcome: { success: boolean; txHash: string },
): Promise<void> {
  const [row] = await db
    .update(userOp)
    .set({
      status: outcome.success ? "included" : "failed",
      success: outcome.success,
      txHash: outcome.txHash || null,
      endedAt: new Date(),
    })
    .where(and(eq(userOp.hash, hash), eq(userOp.status, "sending")))
    .returning()
  if (!row?.subject) return
  const id = row.subject
  if (row.purpose === "invoice-pay") {
    if (outcome.success) {
      const [payer] = await db
        .select({ address: account.address })
        .from(account)
        .where(eq(account.id, row.accountId))
      await settleInvoicePaid(db, id, {
        payer: payer?.address ?? "",
        payerAccountId: row.accountId,
        tx: outcome.txHash,
        at: new Date(),
      })
    } else {
      await releaseLease(db, id, `account:${row.accountId}`)
    }
  } else if (row.purpose === "invoice-cancel" && outcome.success) {
    await settleInvoiceCancelled(db, id, { tx: outcome.txHash, at: new Date(), replacedBy: null })
  }
  await notify(db, topics.invoice(id))
  await notify(db, topics.account(row.accountId))
}

// ------------------------------------------------------------------ the record follows the chain

/**
 * Paid, once: the status, the timeline, the reminders, the sender's notice and email, all in one transaction (Codex's
 * second pass #5). A second call (the receipt and the reconcile both seeing it) changes nothing.
 */
export async function settleInvoicePaid(
  db: Db,
  id: string,
  p: { payer: string; payerAccountId: string | null; tx: string | null; at: Date },
): Promise<boolean> {
  const done = await db.transaction(async (tx) => {
    const [r] = await tx
      .update(invoice)
      .set({
        status: "paid",
        payer: p.payer.toLowerCase(),
        payerAccountId: p.payerAccountId,
        paidTx: p.tx,
        paidAt: p.at,
        leaseHolder: null,
        leaseUntil: null,
        updatedAt: new Date(),
      })
      .where(and(eq(invoice.id, id), inArray(invoice.status, ["open", "cancelled"])))
      .returning()
    if (!r) return null
    await tx
      .insert(invoiceEvent)
      .values({
        invoiceId: id,
        kind: "paid",
        values: { payer: p.payer.toLowerCase(), tx: p.tx ?? "", usd: formatUsd(r.amount ?? 0n) },
        dedupe: `paid:${id}`,
        at: p.at,
      })
      .onConflictDoNothing()
    await tx
      .update(invoiceReminder)
      .set({ status: "skipped", reason: "paid" })
      .where(and(eq(invoiceReminder.invoiceId, id), eq(invoiceReminder.status, "planned")))
    const snap = r.snapshot ? parseSnapshot(r.snapshot) : null
    await addNotice(tx as unknown as Db, r.accountId, {
      kind: "invoice-paid",
      values: {
        usd: formatUsd(r.amount ?? 0n),
        client: snap?.to.name ?? "",
        number: snap?.number ?? "",
      },
      href: `/invoices/${id}`,
      dedupe: `invoice-paid:${id}`,
    })
    return r
  })
  if (!done) return false
  await notify(db, topics.invoice(id))
  await notify(db, topics.account(done.accountId))
  if (done.payerAccountId) await notify(db, topics.account(done.payerAccountId))
  return true
}

export async function settleInvoiceCancelled(
  db: Db,
  id: string,
  c: { tx: string | null; at: Date; replacedBy: string | null },
): Promise<boolean> {
  const done = await db.transaction(async (tx) => {
    const [r] = await tx
      .update(invoice)
      .set({
        status: "cancelled",
        cancelTx: c.tx,
        cancelledAt: c.at,
        leaseHolder: null,
        leaseUntil: null,
        updatedAt: new Date(),
        ...(c.replacedBy ? { replacedById: c.replacedBy } : {}),
      })
      .where(and(eq(invoice.id, id), eq(invoice.status, "open")))
      .returning()
    if (!r) return null
    await tx
      .insert(invoiceEvent)
      .values({
        invoiceId: id,
        kind: r.replacedById ? "replaced" : "cancelled",
        values: { tx: c.tx ?? "", ...(r.replacedById ? { by: r.replacedById } : {}) },
        dedupe: `cancelled:${id}`,
        at: c.at,
      })
      .onConflictDoNothing()
    await tx
      .update(invoiceReminder)
      .set({ status: "skipped", reason: "cancelled" })
      .where(and(eq(invoiceReminder.invoiceId, id), eq(invoiceReminder.status, "planned")))
    return r
  })
  if (!done) return false
  await notify(db, topics.invoice(id))
  await notify(db, topics.account(done.accountId))
  return true
}

/** The relayer creates an issuer's account (no Face ID: the factory is open and the address fixed by the passkey). */
export async function invoiceAccountWork(db: Db, id: string): Promise<void> {
  const [r] = await db.select().from(invoice).where(eq(invoice.id, id))
  if (!r?.issuer) return
  if (await hasCode(getAddress(r.issuer))) {
    await notify(db, topics.invoice(id))
    return
  }
  const keys = await passkeysOf(db, r.accountId)
  const key = keys.find((k) => k.state === "active") ?? keys[0]
  if (!key) return
  try {
    await send(
      db,
      "relayer",
      {
        to: addresses.accountFactory,
        abi: billAccountFactoryAbi,
        functionName: "createAccount",
        args: [key.qx as Hex, key.qy as Hex, BigInt(key.factorySalt)],
      },
      { purpose: "invoice_account", subject: id },
    )
  } catch (e) {
    if (e instanceof LaneBusy) throw e
    if (!(e instanceof Refused)) throw e
  }
  await notify(db, topics.invoice(id))
}

/** The relayer publishes a corrected copy: the old invoice is cancelled on chain in the same transaction. */
export async function invoicePublishWork(db: Db, id: string): Promise<void> {
  const [r] = await db.select().from(invoice).where(eq(invoice.id, id))
  if (!r?.replaces || r.publishTx || !r.signature) return
  const inv = chainInvoiceOf(r)
  if (!inv) return
  if (!(await hasCode(inv.issuer))) {
    await invoiceAccountWork(db, id)
    if (!(await hasCode(inv.issuer))) throw new Error("issuer account not made yet")
  }
  try {
    const sent = await send(
      db,
      "relayer",
      {
        to: addresses.invoices,
        abi: invoicesAbi,
        functionName: "publish",
        args: [invoiceArg(inv), r.signature as Hex],
      },
      { purpose: "invoice_publish", subject: id },
    )
    if (sent.status === "mined") {
      await db.update(invoice).set({ publishTx: sent.hash }).where(eq(invoice.id, id))
      if (r.replacesId)
        await settleInvoiceCancelled(db, r.replacesId, {
          tx: sent.hash,
          at: new Date(),
          replacedBy: id,
        })
    }
  } catch (e) {
    if (e instanceof LaneBusy) throw e
    if (!(e instanceof Refused)) throw e
    console.error(`invoice ${id} publish refused: ${e.errorName}`)
  }
}

// ------------------------------------------------------------------ reminders

/** Remind now: queued at once, unless a reminder already went in the last 24 hours (scheduled or manual). */
export async function remindNow(
  db: Db,
  viewer: Viewer,
  id: string,
  opts: { test?: boolean } = {},
  now = Date.now(),
): Promise<{ kind: "queued" } | Condition | null> {
  const r = await owned(db, viewer, id)
  if (r?.status !== "open") return null
  if (!r.clientEmail) return condition("invoice-no-email")
  const result = await db.transaction(async (tx) => {
    // one reminder budget per invoice: the row lock makes scheduled and manual share it
    await tx.execute(sql`select id from app.invoice where id = ${id} for update`)
    const [last] = await tx
      .select({ at: invoiceReminder.sentAt })
      .from(invoiceReminder)
      .where(and(eq(invoiceReminder.invoiceId, id), eq(invoiceReminder.status, "sent")))
      .orderBy(desc(invoiceReminder.sentAt))
      .limit(1)
    if (last?.at && now - last.at.getTime() < INVOICE_REMINDER_GAP_MS)
      return condition("invoice-reminder-today", { time: lagosTime(last.at) })
    let reminderId: string
    if (opts.test) {
      // the test network's "Send the next reminder now": the next planned one, moved to now
      const [next] = await tx
        .select()
        .from(invoiceReminder)
        .where(and(eq(invoiceReminder.invoiceId, id), eq(invoiceReminder.status, "planned")))
        .orderBy(invoiceReminder.dueAt)
        .limit(1)
      if (!next) return null
      reminderId = next.id
    } else {
      const [m] = await tx
        .insert(invoiceReminder)
        .values({ invoiceId: id, dueAt: new Date(now), kind: "manual" })
        .returning()
      if (!m) return null
      reminderId = m.id
    }
    const queued = await queueClientEmail(
      tx,
      r,
      viewer,
      "invoice-reminder",
      `invoice-reminder:${reminderId}`,
      now,
    )
    await tx
      .update(invoiceReminder)
      .set(
        queued ? { status: "sent", sentAt: new Date(now) } : { status: "skipped", reason: "limit" },
      )
      .where(eq(invoiceReminder.id, reminderId))
    return { kind: "queued" as const }
  })
  await notify(db, topics.invoice(id))
  return result
}

const lagosTime = (d: Date) =>
  new Intl.DateTimeFormat(localeTag(), {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Africa/Lagos",
  }).format(d)

/** Reminders on or off for an open invoice; off skips the planned ones, on plans the rest again. */
export async function setReminders(
  db: Db,
  viewer: Viewer,
  id: string,
  on: boolean,
  now = Date.now(),
): Promise<{ kind: "ok" } | Condition | null> {
  const r = await owned(db, viewer, id)
  if (r?.status !== "open") return null
  if (on && !r.clientEmail) return condition("invoice-no-email")
  await db.transaction(async (tx) => {
    await tx
      .update(invoice)
      .set({ remindersOn: on, updatedAt: new Date(now) })
      .where(eq(invoice.id, id))
    if (!on) {
      await tx
        .update(invoiceReminder)
        .set({ status: "skipped", reason: "off" })
        .where(and(eq(invoiceReminder.invoiceId, id), eq(invoiceReminder.status, "planned")))
      await tx.insert(invoiceEvent).values({
        invoiceId: id,
        kind: "reminders-off",
        dedupe: `off:${id}:${now}`,
        at: new Date(now),
      })
    } else if (r.dueDate) {
      const plan = reminderPlan(now, r.dueDate, r.draft.due.kind)
      const sent = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(invoiceReminder)
        .where(and(eq(invoiceReminder.invoiceId, id), eq(invoiceReminder.status, "sent")))
      const room = Math.max(0, 4 - (sent[0]?.n ?? 0))
      const next = plan.slice(0, room)
      if (next.length)
        await tx
          .insert(invoiceReminder)
          .values(next.map((t) => ({ invoiceId: id, dueAt: new Date(t) })))
    }
  })
  await notify(db, topics.invoice(id))
  return { kind: "ok" }
}

/**
 * Every minute (worker): reminders that are due. Each is checked against the invoice and Aevum when it goes, and
 * again when its email is rendered, so a paid or cancelled invoice never gets one.
 */
export async function sendDueReminders(db: Db, now = Date.now()): Promise<number> {
  const due = await db
    .select()
    .from(invoiceReminder)
    .where(and(eq(invoiceReminder.status, "planned"), lte(invoiceReminder.dueAt, new Date(now))))
    .orderBy(invoiceReminder.dueAt)
    .limit(20)
  let sent = 0
  for (const d of due) {
    const [r] = await db.select().from(invoice).where(eq(invoice.id, d.invoiceId))
    if (r?.status !== "open" || !r.remindersOn) {
      await db
        .update(invoiceReminder)
        .set({ status: "skipped", reason: r?.status ?? "gone" })
        .where(eq(invoiceReminder.id, d.id))
      continue
    }
    const v = await verifyInvoice(r)
    if (v.chain && v.chain !== "open") {
      await db
        .update(invoiceReminder)
        .set({ status: "skipped", reason: `chain-${v.chain}` })
        .where(eq(invoiceReminder.id, d.id))
      continue
    }
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`select id from app.invoice where id = ${r.id} for update`)
      const [last] = await tx
        .select({ at: invoiceReminder.sentAt })
        .from(invoiceReminder)
        .where(and(eq(invoiceReminder.invoiceId, r.id), eq(invoiceReminder.status, "sent")))
        .orderBy(desc(invoiceReminder.sentAt))
        .limit(1)
      if (last?.at && now - last.at.getTime() < INVOICE_REMINDER_GAP_MS) {
        // never two within 24 h: this one waits until the gap is over
        await tx
          .update(invoiceReminder)
          .set({ dueAt: new Date(last.at.getTime() + INVOICE_REMINDER_GAP_MS) })
          .where(eq(invoiceReminder.id, d.id))
        return false
      }
      const queued = await queueClientEmail(
        tx,
        r,
        { accountId: r.accountId },
        "invoice-reminder",
        `invoice-reminder:${d.id}`,
        now,
      )
      await tx
        .update(invoiceReminder)
        .set(
          queued
            ? { status: "sent", sentAt: new Date(now) }
            : { status: "skipped", reason: "limit" },
        )
        .where(eq(invoiceReminder.id, d.id))
      return queued
    })
    if (result) {
      sent++
      await notify(db, topics.invoice(r.id))
    }
  }
  return sent
}

/** At render time (emails.ts): may this invoice email still go? Never after Paid or Cancelled. */
export async function invoiceEmailStillDue(db: Db, invoiceId: string): Promise<InvoiceRow | null> {
  const [r] = await db.select().from(invoice).where(eq(invoice.id, invoiceId))
  if (r?.status !== "open") return null
  const v = await verifyInvoice(r)
  if (v.chain && v.chain !== "open") return null
  return r
}

/**
 * What an invoice email says, read when it is sent: null when it should no longer go (a sent or reminder email for an
 * invoice that is no longer open on our record or on Aevum; a receipt for one that isn't paid).
 */
export async function invoiceMailFacts(
  db: Db,
  id: string,
  kind: "invoice-sent" | "invoice-reminder" | "invoice-receipt",
  now = Date.now(),
) {
  const [r] = await db.select().from(invoice).where(eq(invoice.id, id))
  if (!r?.snapshot) return null
  if (kind === "invoice-receipt") {
    if (r.status !== "paid" && r.status !== "refunded") return null
  } else if (!(await invoiceEmailStillDue(db, id))) return null
  const snap = parseSnapshot(r.snapshot)
  if (!snap) return null
  const due = r.dueAt ?? new Date(now)
  const overdueDays = daysOverdue(due, now)
  return {
    from: snap.from.business || snap.from.name,
    first: firstName(snap.from.name),
    number: snap.number,
    usd: formatUsd(BigInt(snap.total)),
    due: longDate(snap.due),
    receipt: r.draft.due.kind === "receipt",
    dueToday: lagosDate(now) === snap.due,
    overdueDays,
    note: snap.note,
    paidAt: r.paidAt ? longDate(lagosDate(r.paidAt.getTime())) : null,
    tx: r.paidTx ? `${AEVUM_EXPLORER_URL}/tx/${r.paidTx}` : null,
    replyTo: await senderReplyTo(db, r.accountId),
  }
}

/** "24 Dec 2026" from a Lagos date. */
const longDate = (ymd: string) =>
  new Intl.DateTimeFormat(localeTag(), {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${ymd}T00:00:00Z`))

/** The sender's confirmed email, for replies to the client's emails (none when unconfirmed). */
export async function senderReplyTo(db: Db, accountId: string): Promise<string | null> {
  const [a] = await confirmedFor(db, { kind: "account", id: accountId })
  return a?.address ?? null
}

// ------------------------------------------------------------------ the reconcile (D-S06b-7)

/**
 * Every 15 s from the sweep: open invoices whose id the chain has paid, cancelled or made stale (an epoch bump),
 * applied from the indexer's event rows (their transaction and time) by state, not by a cursor, so a gap of any
 * length heals once and a second pass changes nothing.
 */
export async function reconcileInvoices(db: Db): Promise<number> {
  const open = await db
    .select()
    .from(invoice)
    .where(and(eq(invoice.status, "open"), isNotNull(invoice.chainId)))
    .limit(500)
  if (!open.length) return 0
  const ids = open.map((r) => (r.chainId as string).toLowerCase() as Hex)
  const events = await db
    .select()
    .from(invoiceChainEvent)
    .where(inArray(invoiceChainEvent.invoiceId, ids))
    .orderBy(invoiceChainEvent.block, invoiceChainEvent.logIndex)
  let moved = 0
  for (const r of open) {
    const mine = events.filter((e) => e.invoiceId === (r.chainId as string).toLowerCase())
    const paid = mine.find((e) => e.kind === "paid")
    if (paid) {
      const [acct] = paid.payer
        ? await db
            .select({ id: account.id, kind: account.kind })
            .from(account)
            .where(eq(account.address, paid.payer))
        : []
      if (
        await settleInvoicePaid(db, r.id, {
          payer: paid.payer ? await payerBehind(r.chainId as string, paid.payer) : "",
          payerAccountId: acct?.kind === "passkey" ? acct.id : null,
          tx: paid.tx,
          at: new Date(Number(paid.timestamp) * 1000),
        })
      )
        moved++
      continue
    }
    // a cancel counts only in the issuer's own namespace
    const cancel = mine.find(
      (e) => e.kind === "cancelled" && e.issuer === (r.issuer ?? "").toLowerCase(),
    )
    if (cancel) {
      let replacedBy: string | null = null
      if (cancel.replacedBy && cancel.replacedBy !== zeroHash) {
        const [n] = await db
          .select({ id: invoice.id })
          .from(invoice)
          .where(eq(invoice.chainId, cancel.replacedBy))
        replacedBy = n?.id ?? null
      }
      if (
        await settleInvoiceCancelled(db, r.id, {
          tx: cancel.tx,
          at: new Date(Number(cancel.timestamp) * 1000),
          replacedBy,
        })
      )
        moved++
    }
  }
  // epoch bumps: every open invoice of that issuer signed for an older epoch is cancelled
  const issuers = [...new Set(open.map((r) => (r.issuer ?? "").toLowerCase()))]
  const bumps = await db
    .select()
    .from(invoiceChainEvent)
    .where(
      and(eq(invoiceChainEvent.kind, "epoch"), inArray(invoiceChainEvent.issuer, issuers as Hex[])),
    )
  for (const b of bumps) {
    for (const r of open) {
      if ((r.issuer ?? "").toLowerCase() !== b.issuer) continue
      if ((r.epoch ?? 0n) < BigInt(b.epoch ?? "0"))
        if (
          await settleInvoiceCancelled(db, r.id, {
            tx: b.tx,
            at: new Date(Number(b.timestamp) * 1000),
            replacedBy: null,
          })
        )
          moved++
    }
  }
  return moved
}

/** Leases that ran out with nothing signed are let go, so the page opens again for everyone. */
export async function dropStaleInvoiceLeases(db: Db, now = Date.now()): Promise<void> {
  const gone = await db
    .update(invoice)
    .set({ leaseHolder: null, leaseUntil: null, walletAuthSig: null })
    .where(and(eq(invoice.status, "open"), lte(invoice.leaseUntil, new Date(now))))
    .returning({ id: invoice.id })
  for (const g of gone) await notify(db, topics.invoice(g.id))
}

// ------------------------------------------------------------------ giving it back (C12)

/** A paid invoice's refund: the Send it prepares names the invoice, and only that send can mark it Refunded. */
export async function refundTarget(db: Db, viewer: Viewer, id: string) {
  const r = await owned(db, viewer, id)
  if (r?.status !== "paid" || !r.payer || r.amount === null) return null
  return { to: r.payer, amount: r.amount }
}

/** Called when a Send is mined: if it names a paid invoice and matches its payer and amount, it's given back. */
export async function settleInvoiceRefund(
  db: Db,
  s: {
    subject: string | null
    accountId: string
    sendTo: string | null
    amount: bigint | null
    tx: string
  },
): Promise<void> {
  if (!s.subject?.startsWith("invoice:")) return
  const id = s.subject.slice("invoice:".length)
  const [r] = await db
    .update(invoice)
    .set({ status: "refunded", refundTx: s.tx, refundedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(invoice.id, id),
        eq(invoice.accountId, s.accountId),
        eq(invoice.status, "paid"),
        eq(invoice.payer, (s.sendTo ?? "").toLowerCase()),
        eq(invoice.amount, s.amount ?? -1n),
      ),
    )
    .returning()
  if (!r) return
  await db
    .insert(invoiceEvent)
    .values({ invoiceId: id, kind: "refunded", values: { tx: s.tx }, dedupe: `refunded:${id}` })
    .onConflictDoNothing()
  await notify(db, topics.invoice(id))
  if (r.payerAccountId) await notify(db, topics.account(r.payerAccountId))
}

// ------------------------------------------------------------------ deleting an account (C21)

/**
 * After Delete's operation (with `Invoices.bumpEpoch`) is mined: drafts go; every signed invoice stays as a
 * tombstone (its number, its id, Cancelled if it was open) with nothing private kept.
 */
export async function eraseInvoices(tx: Tx, accountId: string, now = new Date()): Promise<void> {
  const mine = await tx
    .select({ id: invoice.id })
    .from(invoice)
    .where(eq(invoice.accountId, accountId))
  const ids = mine.map((m) => m.id)
  if (!ids.length) return
  await tx.delete(invoiceReminder).where(inArray(invoiceReminder.invoiceId, ids))
  await tx.delete(invoiceEvent).where(inArray(invoiceEvent.invoiceId, ids))
  const addrs = await tx
    .select({ id: emailAddress.id })
    .from(emailAddress)
    .where(inArray(emailAddress.invoiceId, ids))
  if (addrs.length) {
    await tx.delete(email).where(
      inArray(
        email.addressId,
        addrs.map((a) => a.id),
      ),
    )
    await tx.delete(emailAddress).where(
      inArray(
        emailAddress.id,
        addrs.map((a) => a.id),
      ),
    )
  }
  await tx.delete(invoice).where(and(eq(invoice.accountId, accountId), eq(invoice.status, "draft")))
  // invoices this account paid for other people keep their payment, without pointing at this account
  await tx
    .update(invoice)
    .set({ payerAccountId: null })
    .where(eq(invoice.payerAccountId, accountId))
  await tx
    .update(invoice)
    .set({ status: "cancelled", cancelledAt: now })
    .where(and(eq(invoice.accountId, accountId), eq(invoice.status, "open")))
  await tx
    .update(invoice)
    .set({
      draft: {
        from: { name: "" },
        client: { name: "" },
        lines: [],
        due: { kind: "receipt", date: "" },
        reminders: false,
      },
      snapshot: null,
      clientEmail: null,
      signature: null,
      leaseHolder: null,
      leaseUntil: null,
      walletFrom: null,
      walletAuthSig: null,
      walletDeviceId: null,
      payerAccountId: null,
      updatedAt: now,
    })
    .where(eq(invoice.accountId, accountId))
}

/** Opened Paid/Refunded/Cancelled times for Activity: the account's invoice rows that moved money. */
export async function invoiceMoney(db: Db, viewer: Viewer, since: Date) {
  return db
    .select()
    .from(invoice)
    .where(
      and(
        or(eq(invoice.accountId, viewer.accountId), eq(invoice.payerAccountId, viewer.accountId)),
        isNotNull(invoice.paidAt),
        gte(invoice.paidAt, since),
      ),
    )
}

/**
 * Every 15 s from the sweep: open invoices whose relayer work may have been lost (the issuer's account not made yet,
 * a corrected copy not yet published). Each job is keyed, so a queued one is never doubled.
 */
export async function followInvoiceRelays(db: Db, now = Date.now()): Promise<void> {
  const recent = await db
    .select({
      id: invoice.id,
      issuer: invoice.issuer,
      replaces: invoice.replaces,
      publishTx: invoice.publishTx,
    })
    .from(invoice)
    .where(and(eq(invoice.status, "open"), gt(invoice.issuedAt, new Date(now - 7 * DAY_MS))))
    .limit(100)
  for (const r of recent) {
    if (r.replaces && !r.publishTx)
      await enqueue(
        QUEUES.relay,
        { kind: "invoice-publish", id: r.id },
        { singletonKey: `pub:${r.id}` },
      )
    else if (r.issuer && !(await hasCode(getAddress(r.issuer)).catch(() => true)))
      await enqueue(
        QUEUES.relay,
        { kind: "invoice-account", id: r.id },
        { singletonKey: `acct:${r.id}` },
      )
  }
}

/** The payer asks for a receipt by email (no confirmation: it is for this invoice only, at most 3 addresses). */
export async function emailInvoiceReceipt(
  db: Db,
  actor: Actor,
  id: string,
  address: string,
): Promise<{ kind: "queued" } | { kind: "refused" } | null> {
  const [r] = await db.select().from(invoice).where(eq(invoice.id, id))
  if (!r || (r.status !== "paid" && r.status !== "refunded")) return null
  const payer =
    (actor.viewer && r.payerAccountId === actor.viewer.accountId) ||
    (actor.device && r.walletDeviceId === actor.device.id)
  if (!payer) return { kind: "refused" }
  const given = await db
    .select({ id: emailAddress.id, address: emailAddress.address })
    .from(emailAddress)
    .where(and(eq(emailAddress.invoiceId, id), ne(emailAddress.address, r.clientEmail ?? "")))
  let addr = given.find((g) => g.address === address)
  if (!addr) {
    if (given.length >= 3) return { kind: "refused" }
    ;[addr] = await db
      .insert(emailAddress)
      .values({
        address,
        invoiceId: id,
        confirmHash: `receipt:${id}:${randomBytes(8).toString("hex")}`,
      })
      .returning({ id: emailAddress.id, address: emailAddress.address })
  }
  if (!addr) return { kind: "refused" }
  await queueEmail(db, {
    addressId: addr.id,
    kind: "invoice-receipt",
    ref: id,
    dedupe: `invoice-receipt:${id}:${addr.id}`,
  })
  return { kind: "queued" }
}

// ------------------------------------------------------------------ AI apps (D-S06b-13)

/**
 * `draft_invoice`: an AI app writes a Draft, "Drafted by <app>". It has no number, no `/i` page and no signature;
 * only the person's Face ID on New invoice sends it. The sender's details come from their last invoice.
 */
export async function mcpDraftInvoice(
  db: Db,
  viewer: Viewer,
  appName: string,
  input: {
    client: string
    clientEmail?: string | undefined
    lines: { description: string; quantity: number; priceUsd: string }[]
    due?: "receipt" | "7" | "14" | "30" | undefined
    note?: string | undefined
  },
  now = Date.now(),
) {
  const [last] = await db
    .select({ draft: invoice.draft })
    .from(invoice)
    .where(
      and(
        eq(invoice.accountId, viewer.accountId),
        ne(invoice.status, "draft"),
        isNotNull(invoice.draft),
      ),
    )
    .orderBy(desc(invoice.createdAt))
    .limit(1)
  const from = last?.draft?.from ?? { name: viewer.displayName ?? "" }
  const email = input.clientEmail?.trim().toLowerCase() || undefined
  const draft: InvoiceDraft = {
    from,
    client: { name: input.client.trim(), ...(email ? { email } : {}) },
    lines: input.lines.map((l) => ({
      description: l.description.trim(),
      quantity: l.quantity,
      unitPrice: (parseUsd(l.priceUsd.replace(/^\$/, "")) ?? 0n).toString(),
    })),
    due: { kind: input.due ?? "14", date: "" },
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    reminders: Boolean(email),
  }
  const r = await saveDraft(db, viewer, { draft, draftedBy: appName })
  if (!r) return null
  const paper = paperOfDraft(r.draft, viewer.address, lagosDate(now))
  return {
    invoiceId: r.id,
    status: "draft" as const,
    signed: false,
    client: paper.to.name,
    lines: paper.lines.map((l) => ({
      description: l.description,
      quantity: l.quantity,
      priceUsd: formatUsd(BigInt(l.unitPrice)),
      amountUsd: formatUsd(BigInt(l.amount)),
    })),
    totalUsd: formatUsd(BigInt(paper.total)),
    due: paper.due,
    draftedBy: appName,
    reviewUrl: `${env.appOrigin()}/invoices/new?draft=${r.id}`,
  }
}

/** `my_invoices`: numbers, clients' names, totals, states and who paid; never a client's email. */
export async function mcpMyInvoices(db: Db, viewer: Viewer, now = Date.now()) {
  const v = await myInvoices(db, viewer, now)
  const ids = v.rows.map((r) => r.id)
  const payers = ids.length
    ? await db
        .select({ id: invoice.id, payer: invoice.payer, tx: invoice.paidTx })
        .from(invoice)
        .where(inArray(invoice.id, ids))
    : []
  const by = new Map(payers.map((p) => [p.id, p]))
  return {
    owedUsd: formatUsd(BigInt(v.owed.total)),
    overdueUsd: formatUsd(BigInt(v.overdue.total)),
    paidThisMonthUsd: formatUsd(BigInt(v.paidThisMonth.total)),
    counts: v.counts,
    invoices: v.rows.slice(0, 50).map((r) => ({
      invoiceId: r.id,
      number: r.number,
      client: r.client,
      state: r.state,
      totalUsd: formatUsd(BigInt(r.amount)),
      due: r.due,
      paidAt: r.paidAt,
      paidBy: by.get(r.id)?.payer ?? null,
      paidTx: by.get(r.id)?.tx ?? null,
      draftedBy: r.draftedBy,
      url:
        r.state === "draft"
          ? `${env.appOrigin()}/invoices/new?draft=${r.id}`
          : `${env.appOrigin()}/i/${r.id}`,
    })),
  }
}
