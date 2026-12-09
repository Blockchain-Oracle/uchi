/**
 * The payment state machine: every way to pay ends in these states (product-fidelity/flows/pay.md). The biller's
 * side (`status`) and the money on chain (`chain`, a mirror of BillEscrow's Status) are kept apart: a bill can be
 * Delivered while its money is still held (Settling), and a release that fails leaves it to be reclaimed.
 */

export const PAYMENT_STATUSES = [
  /** Prepared and waiting for the payer's Face ID, or sent to the bundler and not yet mined. */
  "signing",
  /** The operation never funded the order (cancelled, expired, or it ran and failed). Nothing was taken. */
  "not_funded",
  /** The money is in the escrow; the biller hasn't been asked yet. */
  "held",
  /** The request is saved and sent to the biller. */
  "sent",
  /** Sent more than two minutes ago and still not confirmed. */
  "taking_longer",
  /** The biller answered "delivered" but the answer doesn't match what was bought: never released. */
  "unresolved",
  /** The biller delivered (with the token when there is one). Settling while `chain` is still `held`. */
  "delivered",
  /** A definite failure: the refund is being sent. */
  "refunding",
  /** The refund is mined. */
  "refunded",
  /** Nobody delivered by the deadline: the money came back through `refundExpired`. */
  "reclaimed",
  /** The biller delivered after the money came back: the person keeps both. */
  "delivered_after_refund",
] as const
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number]

/** BillEscrow's `Status` for this order, as read from the chain. */
export const CHAIN_STATUSES = ["none", "held", "released", "refunded", "reclaimed"] as const
export type ChainStatus = (typeof CHAIN_STATUSES)[number]

const FINAL: ReadonlySet<PaymentStatus> = new Set([
  "not_funded",
  "refunded",
  "reclaimed",
  "delivered_after_refund",
])

const NEXT: Record<PaymentStatus, readonly PaymentStatus[]> = {
  signing: ["held", "not_funded"],
  not_funded: [],
  // Name or price moved before dispatch → refunding; past the vend cutoff without a dispatch → reclaimed.
  held: ["sent", "refunding", "reclaimed"],
  sent: ["delivered", "taking_longer", "unresolved", "refunding", "reclaimed"],
  taking_longer: ["delivered", "unresolved", "refunding", "reclaimed"],
  // A later requery can still prove the delivery; otherwise the deadline brings the money back.
  unresolved: ["delivered", "reclaimed", "refunding"],
  // A release that never lands (settle paused, daily cap, deadline) ends with the money reclaimed.
  delivered: ["delivered_after_refund"],
  // A refund that never lands is reclaimed at the deadline by anyone.
  refunding: ["refunded", "reclaimed"],
  refunded: ["delivered_after_refund"],
  reclaimed: ["delivered_after_refund"],
  delivered_after_refund: [],
}

export class IllegalTransition extends Error {
  readonly from: PaymentStatus
  readonly to: PaymentStatus
  constructor(from: PaymentStatus, to: PaymentStatus) {
    super(`payment can't go from ${from} to ${to}`)
    this.from = from
    this.to = to
  }
}

export function canMove(from: PaymentStatus, to: PaymentStatus): boolean {
  return NEXT[from].includes(to)
}

/** The next version of a payment moved to `to`; throws on a move the flow doesn't allow. */
export function move<P extends { status: PaymentStatus; version: number }>(
  payment: P,
  to: PaymentStatus,
): P {
  if (!canMove(payment.status, to)) throw new IllegalTransition(payment.status, to)
  return { ...payment, status: to, version: payment.version + 1 }
}

export const isFinal = (status: PaymentStatus) => FINAL.has(status)

/** Delivered, with the money still on its way to settlement. */
export const isSettling = (status: PaymentStatus, chain: ChainStatus) =>
  status === "delivered" && chain === "held"

/** Where the money is, said simply: still held, gone on to the biller's side, or back with the payer. */
export function moneyIs(chain: ChainStatus): "nowhere" | "held" | "paid" | "back" {
  if (chain === "held") return "held"
  if (chain === "released") return "paid"
  if (chain === "refunded" || chain === "reclaimed") return "back"
  return "nowhere"
}

/**
 * The status a payment must take when the chain says its order ended, whatever the worker thought. The chain is the
 * truth: a reclaim or refund seen on chain closes the payment even if no job of ours sent it.
 */
export function statusForChain(status: PaymentStatus, chain: ChainStatus): PaymentStatus {
  if (chain === "reclaimed") {
    if (status === "delivered" || status === "delivered_after_refund")
      return "delivered_after_refund"
    return "reclaimed"
  }
  if (chain === "refunded") {
    if (status === "delivered" || status === "delivered_after_refund")
      return "delivered_after_refund"
    return "refunded"
  }
  if (chain === "held" && status === "signing") return "held"
  return status
}
