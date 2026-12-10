/**
 * The biller's side of a payment, as pure decisions: when to ask the biller, when only to ask again, when to give
 * the money back, and whether a "delivered" answer is really the bill that was paid for. The worker does the I/O;
 * every rule lives here so it can be tested and never vends twice.
 *
 * Sources: todoku-teardown.md §3 and §9 (lessons 2–5), Codex C9 and C11, the S02 pre-mortem #1 and #2.
 */
import {
  FLOAT_RETRY_MS,
  LAST_QUERY_BEFORE_DEADLINE_MS,
  REQUERY_EVERY_MS,
  REQUERY_JITTER,
  REQUERY_LADDER_MS,
  SAME_NUMBER_SPACING_MS,
  VEND_CUTOFF_MS,
  VTPASS_REQUEST_ID_TIME_ZONE,
} from "@uchi/config"

/** What a provider's answer means, whatever its wording. */
export type ProviderOutcome =
  | { kind: "delivered"; delivery: Delivery }
  /** Accepted, not finished (`099`, status `initiated` or `pending`). */
  | { kind: "pending" }
  /** Definitely not done and not charged: `016`, `040`, `091`, or a refusal of the request itself. */
  | { kind: "failed"; code: string; reason: FailureReason }
  /** `019`: VTpass refused it as a likely duplicate; nothing was bought. */
  | { kind: "duplicate" }
  /** `015` on requery: VTpass doesn't know the id (proves nothing on its own: see `decideAfterRequery`). */
  | { kind: "unknown_id" }
  /** `018`: our float at VTpass is too low; nothing was bought. */
  | { kind: "float_empty" }
  /** `085` to our `pay`: the id's date isn't today in Lagos (a prepared attempt sent after midnight). Not bought. */
  | { kind: "id_refused" }
  /** A timeout, a network error, a 5xx, or an answer we can't read. Nothing is known. */
  | { kind: "no_answer" }

export type FailureReason = "biller_failed" | "below_minimum" | "above_maximum" | "rejected"

/** What a provider says it delivered. Amounts in kobo; secrets as the provider returned them, cleaned. */
export type Delivery = {
  requestId: string
  productName: string | null
  /** The meter, smartcard, phone or profile the provider charged. */
  uniqueElement: string | null
  /** Gross naira: unit price × quantity (never `total_amount`, which is after commission). */
  grossKobo: bigint | null
  quantity: number | null
  reference: string | null
  secrets: Secrets
}

export type Secrets = {
  token?: string
  /** Key-change codes, entered before the token, in order. */
  kcts?: string[]
  resetToken?: string
  configureToken?: string
  units?: string
  /** WAEC result checker cards. */
  cards?: { serial: string; pin: string }[]
  /** JAMB PIN. */
  pin?: string
  /** Showmax voucher. */
  voucher?: string
}

/** What a delivery must carry before it counts: nothing, a token, PIN cards, a PIN, or a voucher. */
export type SecretNeeded = "none" | "token" | "cards" | "pin" | "voucher"

export type Expected = {
  requestId: string
  /** The provider's own name for the product, from its catalogue, when known. */
  productName: string | null
  number: string
  grossKobo: bigint
  quantity: number
  secret: SecretNeeded
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "")

/**
 * Every way a "delivered" answer differs from what was paid for. Empty means it may be released (pre-mortem #2).
 */
export function deliveryMismatches(expected: Expected, d: Delivery): string[] {
  const out: string[] = []
  if (d.requestId !== expected.requestId) out.push("request id")
  if (expected.productName && d.productName && norm(d.productName) !== norm(expected.productName))
    out.push("product")
  if (d.uniqueElement !== null && norm(d.uniqueElement) !== norm(expected.number))
    out.push("number")
  if (d.grossKobo === null || d.grossKobo !== expected.grossKobo) out.push("amount")
  if (d.quantity !== null && d.quantity !== expected.quantity) out.push("quantity")
  const s = d.secrets
  switch (expected.secret) {
    case "token":
      if (!s.token) out.push("token")
      break
    case "cards":
      if ((s.cards?.length ?? 0) < expected.quantity) out.push("cards")
      break
    case "pin":
      if (!s.pin) out.push("pin")
      break
    case "voucher":
      if (!s.voucher) out.push("voucher")
      break
    case "none":
      break
  }
  return out
}

// ------------------------------------------------------------------ attempts

/**
 * One request to the biller. `prepared`: saved with its id and body, never sent. `dispatching`: marked right before
 * the HTTP call, so a crash after this point can't know whether the biller got it. `answered`: its answer is saved.
 */
export type AttemptState = "prepared" | "dispatching" | "answered"

/** The worker's next move for a payment's live attempt. */
export type Step =
  /** Send this attempt (same id, same body). */
  | { do: "dispatch" }
  /** Ask the biller about this attempt again after `afterMs`. */
  | { do: "requery"; afterMs: number }
  /** Make a new attempt with a fresh id after `afterMs` (only after confirmed non-execution). */
  | { do: "new_attempt"; afterMs: number }
  /** Release the money: the delivery matches. */
  | { do: "release" }
  /** Give the money back now, with this reason. */
  | { do: "refund"; reason: "BillerFailed" | "Other" }
  /** Keep the money held and raise an alarm: a "delivered" answer that doesn't match. The deadline refunds it. */
  | { do: "hold_unresolved"; mismatches: string[] }
  /** Nothing more to send: wait for the deadline's reclaim. */
  | { do: "wait_for_deadline" }

/** The wait before the n-th requery (0-based), jittered ±20% by `random` in [0, 1). */
export function requeryDelay(n: number, random: number = Math.random()): number {
  const base = REQUERY_LADDER_MS[n] ?? REQUERY_EVERY_MS
  return Math.round(base * (1 - REQUERY_JITTER + 2 * REQUERY_JITTER * random))
}

export type Clock = {
  now: number
  /** The order's `deliverBy`, in ms. */
  deliverBy: number
  /** How many requeries this attempt has had. */
  requeries: number
  random?: number
}

/** May a request still be sent to the biller? */
export const mayVend = (c: Pick<Clock, "now" | "deliverBy">) => c.now < c.deliverBy - VEND_CUTOFF_MS

/** The next requery, or wait for the deadline when the last question has been asked. */
function nextQuery(c: Clock): Step {
  const lastAt = c.deliverBy - LAST_QUERY_BEFORE_DEADLINE_MS
  if (c.now >= lastAt) return { do: "wait_for_deadline" }
  const wait = requeryDelay(c.requeries, c.random)
  return { do: "requery", afterMs: Math.min(wait, lastAt - c.now) }
}

function retryOrWait(c: Clock, afterMs: number): Step {
  return mayVend({ now: c.now + afterMs, deliverBy: c.deliverBy })
    ? { do: "new_attempt", afterMs }
    : { do: "wait_for_deadline" }
}

function onDelivered(expected: Expected, d: Delivery): Step {
  const mismatches = deliveryMismatches(expected, d)
  return mismatches.length === 0 ? { do: "release" } : { do: "hold_unresolved", mismatches }
}

/**
 * After a restart, or when a job picks up an attempt: what may be done without risking a second purchase.
 * A `dispatching` attempt with no saved answer is ambiguous: it is only ever asked about, never sent again.
 */
export function decideOnPickup(state: AttemptState, c: Clock): Step {
  if (state === "prepared") return mayVend(c) ? { do: "dispatch" } : { do: "wait_for_deadline" }
  return nextQuery(c)
}

/** The answer to our own `pay` call. */
export function decideAfterPay(outcome: ProviderOutcome, expected: Expected, c: Clock): Step {
  switch (outcome.kind) {
    case "delivered":
      return onDelivered(expected, outcome.delivery)
    case "failed":
      return { do: "refund", reason: outcome.reason === "biller_failed" ? "BillerFailed" : "Other" }
    case "duplicate":
      // Refused before it was processed; confirm by asking about this id before trying a fresh one.
      return { do: "requery", afterMs: requeryDelay(0, c.random) }
    case "float_empty":
      // Refused before it was processed: a fresh id once the float is back, if there is still time.
      return retryOrWait(c, FLOAT_RETRY_MS)
    case "id_refused":
      // VTpass refused the id (its Lagos date has passed, across midnight): ask about the saved id first, so a
      // purchase it did make under that id is found, and only then try a fresh one (S00 review)
      return { do: "requery", afterMs: requeryDelay(0, c.random) }
    case "pending":
    case "unknown_id":
    case "no_answer":
      return nextQuery(c)
  }
}

/**
 * The answer to a requery. `refusedAsDuplicate` is true when our own `pay` for this id was answered `019` (or `085`,
 * an id whose Lagos date has passed; a requery of such an id still answers with the real outcome, sandbox 10 Dec): only
 * then does "unknown id" confirm that nothing was bought (pre-mortem #1). Otherwise `015` proves nothing.
 */
export function decideAfterRequery(
  outcome: ProviderOutcome,
  expected: Expected,
  c: Clock,
  refusedAsDuplicate: boolean,
): Step {
  switch (outcome.kind) {
    case "delivered":
      return onDelivered(expected, outcome.delivery)
    case "failed":
      return { do: "refund", reason: outcome.reason === "biller_failed" ? "BillerFailed" : "Other" }
    case "unknown_id":
    case "duplicate":
      // After our own `019`, VTpass answers a requery with `019` (it kept the refusal) or `015`: either confirms
      // nothing was bought (sandbox, 9 Dec). Without our own `019` first, neither proves anything.
      return refusedAsDuplicate ? retryOrWait(c, SAME_NUMBER_SPACING_MS) : nextQuery(c)
    case "float_empty":
    case "id_refused":
    case "pending":
    case "no_answer":
      return nextQuery(c)
  }
}

/** When the same product and number may next be sent, given when it was last sent (by anyone). */
export function nextSlotFor(lastSentAt: number | null, now: number): number {
  if (lastSentAt === null) return now
  return Math.max(now, lastSentAt + SAME_NUMBER_SPACING_MS)
}

/** A request id: 12 digits of Lagos time, our marker, then random characters (VTpass's rule). */
export function vtpassRequestId(at: Date, marker: string, random: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: VTPASS_REQUEST_ID_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ""
  return `${get("year")}${get("month")}${get("day")}${get("hour")}${get("minute")}${marker}${random}`
}
