/**
 * Payments: every change goes through core's state machine, bumps the version and notifies, in one transaction.
 * Snapshots come in two types: the public one (the receipt, anyone) and the private one (the payer only).
 */
import type { PrivatePayment, PublicPayment } from "@uchi/api"
import { currencyOf } from "@uchi/config"
import {
  type ChainStatus,
  formatRateIn,
  isSettling,
  move,
  type PaymentStatus,
  statusForChain,
} from "@uchi/core"
import { type Db, payLink, payment, quote, userOp } from "@uchi/db"
import { and, eq, inArray, sql } from "drizzle-orm"
import { openJson } from "./crypto.ts"
import { queuePaymentEmails } from "./email-queue.ts"
import { notify, topics } from "./notify.ts"
import { paymentNotices } from "./payment-notices.ts"

export type PaymentRow = typeof payment.$inferSelect
export type QuoteRow = typeof quote.$inferSelect
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]
type Patch = Partial<Omit<PaymentRow, "id" | "status" | "version" | "chain">>

/** Moves a payment to `to` (throws on a move the flow forbids), applies `patch`, and notifies. */
export async function movePayment(
  tx: Tx,
  id: string,
  to: PaymentStatus,
  patch: Patch = {},
): Promise<PaymentRow> {
  const [row] = await tx.select().from(payment).where(eq(payment.id, id)).for("update")
  if (!row) throw new Error(`no payment ${id}`)
  if (row.status === to) {
    const [same] = await tx
      .update(payment)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(payment.id, id))
      .returning()
    return same ?? row
  }
  const next = move(row, to)
  const [updated] = await tx
    .update(payment)
    .set({ ...patch, status: next.status, version: next.version, updatedAt: new Date() })
    .where(eq(payment.id, id))
    .returning()
  if (!updated) throw new Error(`payment ${id} vanished`)
  await notify(tx, topics.payment(id), updated.version)
  await notify(tx, topics.account(updated.accountId), updated.version)
  // an attempt that ended unpaid lets go of its link's lease, so the link is open again at once and its asker can
  // cancel or ask again (the lease would otherwise run out the payer's quote)
  if (updated.linkId && (updated.status === "refunded" || updated.status === "reclaimed")) {
    await tx
      .update(payLink)
      .set({ leaseHolder: null, leaseUntil: null })
      .where(and(eq(payLink.id, updated.linkId), eq(payLink.paymentId, id)))
  }
  // a pay link's page follows its payment (acceptance/S04.md)
  if (updated.linkId) await notify(tx, topics.link(updated.linkId), updated.version)
  // delivered or money back: the emails go with the change, in its transaction (D-S04-11)
  await queuePaymentEmails(tx, updated)
  await paymentNotices(tx, updated, row.status)
  return updated
}

/** Records what the chain says about the order, and the status that follows from it (the chain is the truth). */
export async function applyChain(
  tx: Tx,
  id: string,
  chain: ChainStatus,
  patch: Patch = {},
): Promise<PaymentRow> {
  const [row] = await tx.select().from(payment).where(eq(payment.id, id)).for("update")
  if (!row) throw new Error(`no payment ${id}`)
  const status = statusForChain(row.status, chain)
  if (status === row.status && chain === row.chain && Object.keys(patch).length === 0) return row
  const [updated] = await tx
    .update(payment)
    .set({ ...patch, chain, status, version: row.version + 1, updatedAt: new Date() })
    .where(eq(payment.id, id))
    .returning()
  if (!updated) throw new Error(`payment ${id} vanished`)
  await notify(tx, topics.payment(id), updated.version)
  await notify(tx, topics.account(updated.accountId), updated.version)
  // a pay link's page follows its payment (acceptance/S04.md)
  if (updated.linkId) await notify(tx, topics.link(updated.linkId), updated.version)
  if (status !== row.status) {
    await queuePaymentEmails(tx, updated)
    await paymentNotices(tx, updated, row.status)
  }
  return updated
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

/** The receipt anyone may see. Built field by field: nothing private can slip in. */
export function publicPayment(p: PaymentRow, q: QuoteRow, signed = false): PublicPayment {
  return {
    id: p.id,
    autoTopupId: p.autoTopupId,
    slug: p.receiptSlug,
    version: p.version,
    status: p.status,
    settling: isSettling(p.status, p.chain),
    signed: p.status === "signing" && signed,
    kind: p.kind,
    serviceId: p.serviceId,
    variant: (q.ask as { variant?: string } | null)?.variant ?? null,
    plan: q.planName,
    numberLast4: p.numberLast4,
    nameChecked: p.verifiedName !== null,
    kobo: p.kobo.toString(),
    usd: p.usd.toString(),
    rate: {
      text: formatRateIn(
        { scaled: BigInt(q.rateScaled), decimals: q.rateDecimals },
        currencyOf(p.serviceId),
      ),
      source: q.rateSource,
      at: q.rateAt.toISOString(),
    },
    createdAt: p.createdAt.toISOString(),
    deliverBy: iso(p.deliverBy),
    held: { at: iso(p.heldAt), tx: p.fundTx },
    sent: { at: iso(p.sentAt), tx: null },
    delivered: { at: iso(p.deliveredAt), tx: p.releaseTx },
    refunded: { at: p.refundTx ? iso(p.endedAt) : null, tx: p.refundTx, reason: p.refundReason },
    reclaimed: { at: p.reclaimTx ? iso(p.endedAt) : null, tx: p.reclaimTx },
    proofHash: p.proofHash,
    proofSalt: p.proofSalt,
    orderId: p.orderId,
    testNetwork: true,
  }
}

/** The payer's own view: the public one plus the name, the number and the secrets. */
export function privatePayment(p: PaymentRow, q: QuoteRow, signed = false): PrivatePayment {
  return {
    ...publicPayment(p, q, signed),
    verifiedName: p.verifiedName,
    number: p.number,
    providerReference: p.providerReference,
    secrets: p.secretsEnc ? openJson<PrivatePayment["secrets"]>(p.secretsEnc) : null,
    unresolved: p.unresolved ?? null,
  }
}

export async function loadPayment(db: Db, where: { id: string } | { slug: string }) {
  const [row] = await db
    .select({ p: payment, q: quote })
    .from(payment)
    .innerJoin(quote, eq(quote.id, payment.quoteId))
    .where("id" in where ? eq(payment.id, where.id) : eq(payment.receiptSlug, where.slug))
  if (!row) return null
  // between the passkey and Aevum including it, the payment is still "signing": its operation says it was signed
  let signed = false
  if (row.p.status === "signing") {
    const [op] = await db
      .select({ n: sql<number>`1` })
      .from(userOp)
      .where(
        and(
          eq(userOp.paymentId, row.p.id),
          eq(userOp.purpose, "fund"),
          inArray(userOp.status, ["sending", "included"]),
        ),
      )
      .limit(1)
    signed = !!op
  }
  return { ...row, signed }
}
