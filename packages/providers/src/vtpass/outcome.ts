/**
 * What a VTpass answer to `pay` or `requery` means (research/providers.md §1.6–§1.9; Todoku's lessons 3, 5, 8, 9).
 * Anything unclear means "nothing is known": the worker asks again and never pays twice.
 */
import type { Delivery, ProviderOutcome, Secrets } from "@uchi/core"
import { koboFromProvider } from "@uchi/core"
import type { Answer } from "./client.ts"

type Json = Record<string, unknown>
const obj = (v: unknown): Json | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null
const str = (v: unknown): string | null =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : null

/** A value VTpass may send as "", "N/A", null or with a "Token : " style prefix, cleaned or null. */
export function clean(v: unknown): string | null {
  const s = str(v)?.trim()
  if (!s || /^n\/?a$/i.test(s) || s === "null") return null
  return (
    s.replace(/^(token|pin|serial|kct\d?|reset token|configure token)\s*:\s*/i, "").trim() || null
  )
}

/** Definite failures: nothing was bought, and the money goes back. */
const FAILED: Record<string, "biller_failed" | "below_minimum" | "above_maximum" | "rejected"> = {
  "016": "biller_failed",
  "040": "biller_failed",
  "091": "biller_failed",
  "030": "biller_failed",
  "034": "biller_failed",
  "035": "biller_failed",
  "010": "rejected",
  "011": "rejected",
  "012": "rejected",
  "013": "below_minimum",
  "017": "above_maximum",
  "031": "rejected",
  "032": "rejected",
}

/** The outcome of an answer to our own `pay`, or to a `requery`. */
export function outcomeOf(answer: Answer, call: "pay" | "requery"): ProviderOutcome {
  const body = obj(answer?.body)
  if (!answer || answer.status >= 500 || !body) return { kind: "no_answer" }
  const code = str(body.code)
  if (code === null) return { kind: "no_answer" }

  if (code === "000") {
    const tx = obj(obj(body.content)?.transactions)
    const status = str(tx?.status)?.toLowerCase()
    if (status === "delivered") return { kind: "delivered", delivery: deliveryOf(body) }
    if (status === "failed" || status === "reversed")
      return { kind: "failed", code: `000/${status}`, reason: "biller_failed" }
    return { kind: "pending" }
  }
  if (code === "099" || code === "089") return { kind: "pending" }
  if (code === "015") return { kind: "unknown_id" }
  if (code === "019") return { kind: "duplicate" }
  if (code === "018") return { kind: "float_empty" }
  if (code === "085") return call === "pay" ? { kind: "id_refused" } : { kind: "no_answer" }
  const failed = FAILED[code]
  // A failure code is definite only as the answer to a request; on requery only 016 and 040 describe the
  // transaction itself (the rest describe the requery call).
  if (failed && (call === "pay" || code === "016" || code === "040"))
    return { kind: "failed", code, reason: failed }
  // 014 (id exists), 044, 083 (system error), account and key problems: nothing is known.
  return { kind: "no_answer" }
}

/** What a "delivered" answer says it delivered, with the secrets cleaned. */
export function deliveryOf(body: Json): Delivery {
  const tx = obj(obj(body.content)?.transactions) ?? {}
  const extras = obj(tx.extras) ?? {}
  const unit = tx.unit_price ?? null
  const quantity = tx.quantity === undefined || tx.quantity === null ? null : Number(tx.quantity)
  let grossKobo: bigint | null = null
  try {
    if (unit !== null && quantity !== null && Number.isFinite(quantity)) {
      grossKobo = koboFromProvider(str(unit) ?? "") * BigInt(quantity)
    } else if (body.amount !== undefined) {
      grossKobo = koboFromProvider(str(body.amount) ?? "")
    }
  } catch {
    grossKobo = null
  }
  return {
    requestId: str(body.requestId) ?? "",
    productName: str(tx.product_name),
    uniqueElement: str(tx.unique_element),
    grossKobo,
    quantity: quantity !== null && Number.isFinite(quantity) ? quantity : null,
    reference: str(tx.transactionId),
    secrets: secretsOf(body, extras),
  }
}

function secretsOf(body: Json, extras: Json): Secrets {
  const pick = (...keys: string[]) => {
    for (const k of keys) {
      const v = clean(body[k]) ?? clean(extras[k])
      if (v) return v
    }
    return null
  }
  const s: Secrets = {}
  const cardsRaw = Array.isArray(body.cards)
    ? body.cards
    : Array.isArray(extras.cards)
      ? extras.cards
      : null
  if (cardsRaw) {
    const cards = cardsRaw
      .map((c) => obj(c))
      .filter((c): c is Json => c !== null)
      .map((c) => ({ serial: clean(c.Serial ?? c.serial) ?? "", pin: clean(c.Pin ?? c.pin) ?? "" }))
      .filter((c) => c.pin !== "")
    if (cards.length > 0) s.cards = cards
  }
  const pin = pick("Pin", "pin")
  if (pin && !s.cards) s.pin = pin
  const token = pick("token", "mainToken", "Token")
  if (token) s.token = token
  else if (!s.cards && !s.pin) {
    // Showmax vouchers arrive only as purchased_code; WAEC's and JAMB's repeat their cards or PIN.
    const code = pick("purchased_code")
    if (code) s.voucher = code
  }
  const kcts = ["kct1", "kct2", "KCT1", "KCT2"]
    .map((k) => pick(k))
    .filter((v): v is string => v !== null)
  if (kcts.length > 0) s.kcts = [...new Set(kcts)]
  const reset = pick("resetToken")
  if (reset) s.resetToken = reset
  const configure = pick("configureToken")
  if (configure) s.configureToken = configure
  const units = pick("units", "mainTokenUnits")
  if (units) s.units = units
  return s
}
