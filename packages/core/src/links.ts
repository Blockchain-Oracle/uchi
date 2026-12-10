/**
 * A pay link's state (acceptance/S04.md, product-fidelity/flows/pay-link.md "Link states"), from its row, its current
 * attempt's payment and the time. Pure, so the asker's view, `/p` and the lease all read the same answer.
 */
import type { PaymentStatus } from "./payment.ts"

export type LinkState =
  | "open"
  /** A payer holds the lease: one payer at a time (D-S04-3). */
  | "being_paid"
  /** This attempt's payment is held, sent, delivered or being refunded: the link follows the payment. */
  | "paid"
  /** This attempt's payment ended without delivery: the asker may Ask again, a payer may Pay again. */
  | "refunded"
  | "expired"
  | "cancelled"
  | "replaced"

export type LinkFacts = {
  status: "open" | "cancelled" | "replaced"
  expiresAt: number
  leaseUntil: number | null
  /** This attempt's payment, if one was prepared. */
  payment: { status: PaymentStatus } | null
}

/** A payment that never took money, or gave it all back. */
const ENDED_UNPAID: readonly PaymentStatus[] = ["refunded", "reclaimed"]

export function linkState(f: LinkFacts, now: number): LinkState {
  if (f.status === "cancelled") return "cancelled"
  if (f.status === "replaced") return "replaced"
  const p = f.payment?.status
  // money on chain beats every clock: a funding that landed makes the link paid (Codex #4)
  if (p && p !== "signing" && p !== "not_funded" && !ENDED_UNPAID.includes(p)) return "paid"
  // a lease beside an attempt that already ended unpaid was that payer's, and it's over: the link is open again at
  // once, not "someone is paying" for the rest of their quote (a new payer's lease starts with no payment)
  const ended = p !== undefined && ENDED_UNPAID.includes(p)
  if (!ended && f.leaseUntil !== null && f.leaseUntil > now) return "being_paid"
  if (f.expiresAt <= now) return "expired"
  if (ended) return "refunded"
  return "open"
}

/** May this payer take the lease now? The lease's own holder may come back to it (a cancelled Face ID, a retry). */
export function mayLease(state: LinkState, holderIsMe: boolean): boolean {
  if (state === "open" || state === "refunded") return true
  return state === "being_paid" && holderIsMe
}

/** The asker may edit or cancel only while nobody holds a quote for it and nothing was paid (D-S04-2). */
export function mayChange(state: LinkState): boolean {
  return state === "open" || state === "refunded" || state === "expired"
}

const TITLES = new Set([
  "MR",
  "MRS",
  "MS",
  "MISS",
  "DR",
  "CHIEF",
  "ALHAJI",
  "ALHAJA",
  "PROF",
  "ENGR",
])

/**
 * Whether a name checked again is the one seen before (D-S04-6). Billers send the same holder in different cases and
 * spacings ("TESTMETER1", "Testmeter1", "ADA  OKAFOR."), and that mustn't stop a payer as "the name changed"; a
 * different person still reads as different. A missing name is never the same as a name.
 */
export function sameName(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const key = (n: string) =>
    n
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toUpperCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim()
  return key(a) === key(b)
}

/**
 * A name as public pages show it (D-S04-5): titles and the first name whole, every other word as its initial.
 * "ADEBAYO FOLASADE" → "ADEBAYO F."; "MRS ADEBAYO FOLASADE O" → "MRS ADEBAYO F. O."
 */
export function maskName(name: string | null): string | null {
  if (!name) return null
  const words = name.trim().split(/\s+/)
  let kept = false
  return words
    .map((w) => {
      if (!kept && TITLES.has(w.replace(/\.$/, "").toUpperCase())) return w
      if (!kept) {
        kept = true
        return w
      }
      return `${w[0]}.`
    })
    .join(" ")
}

export type NumberKind = "meter" | "smartcard" | "phone" | "jamb"

/** What a bill's number is called (the pay flow's spec says the same): a meter, a smartcard, a phone, a profile code. */
export function numberKindOf(kind: string, serviceId: string): NumberKind {
  if (kind === "electricity") return "meter"
  if (kind === "tv") return serviceId === "showmax" ? "phone" : "smartcard"
  if (kind === "exam" && serviceId === "jamb") return "jamb"
  return "phone"
}
