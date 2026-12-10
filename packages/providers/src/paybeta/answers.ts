/**
 * What a Paybeta answer means (docs.paybeta.ng, read 10 Dec 2026), in the same terms as VTpass's: a name check, or a
 * purchase's outcome. Anything unclear means "nothing is known": the worker asks again and never pays twice.
 */
import type { Delivery, ProviderOutcome, Secrets } from "@uchi/core"
import { koboFromProvider } from "@uchi/core"
import type { Answer } from "../vtpass/client.ts"
import { clean } from "../vtpass/outcome.ts"
import type { NameCheck } from "../vtpass/verify.ts"

type Json = Record<string, unknown>
const obj = (v: unknown): Json | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null
const str = (v: unknown): string | null =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : null
/** Paybeta writes "0" where there is no token, unit or voucher. */
const secret = (v: unknown): string | null => {
  const c = clean(v)
  return c && c !== "0" ? c : null
}
/** Naira as Paybeta sends it (2000, 496.5, "1,000.00") in kobo, or null. */
function kobo(v: unknown): bigint | null {
  const s = str(v)?.replace(/[₦,\s]/g, "")
  if (!s) return null
  try {
    return koboFromProvider(s)
  } catch {
    return null
  }
}

/**
 * The name check (`/v2/electricity/validate`, `/v2/cable/validate`). A wrong number answers 422 ("Invalid meter
 * number", "Invalid Smart Card Number"); a 5xx or an empty body says nothing about the number.
 */
export function paybetaNameCheckOf(answer: Answer): NameCheck {
  if (!answer) return { kind: "unavailable" }
  if (answer.status >= 500) return { kind: "provider-down" }
  if (answer.status === 422) return { kind: "not_found" }
  const body = obj(answer.body)
  if (!body || answer.status !== 200) return { kind: "unavailable" }
  if (str(body.status)?.toLowerCase() !== "successful") return { kind: "unavailable" }
  const data = obj(body.data) ?? {}
  const name = clean(data.customerName)
  if (!name) return { kind: "not_found" }
  // the sandbox sends `minimumAmount` ("4318.90"); the docs show `minimuVendAmount`
  const min = kobo(data.minimumAmount ?? data.minimuVendAmount ?? data.minimumVendAmount)
  return {
    kind: "found",
    name,
    address: clean(data.customerAddress),
    owesKobo: null,
    minimumKobo: min !== null && min > 0n ? min : null,
    meterType: clean(data.meterType),
    status: null,
    dueDate: null,
    bouquet: null,
    renewalKobo: null,
    canVend: true,
  }
}

/** What a "successful" purchase or query says it delivered (`data`), with the secrets cleaned. */
export function paybetaDeliveryOf(data: Json): Delivery {
  const s: Secrets = {}
  const token = secret(data.token)
  if (token) s.token = token
  const units = secret(data.unit)
  if (units) s.units = units
  const voucher = secret(data.voucher)
  if (voucher) s.voucher = voucher
  const pin = secret(data.pin)
  if (pin) s.pin = pin
  return {
    requestId: str(data.reference) ?? "",
    productName: str(data.biller) ?? str(data.product),
    uniqueElement: str(data.customerId),
    grossKobo: kobo(data.amount),
    quantity: null,
    reference: str(data.transactionId),
    secrets: s,
  }
}

/**
 * The outcome of our own purchase. `successful` is delivered; `pending`, a 5xx, an empty body or status `unknown`
 * leave it to the query or the webhook; `failed` is definite (the sandbox refunds its test wallet); a 422 refused the
 * request before buying; 409 refused an identical purchase within 5 minutes, so nothing new was bought. A refusal of
 * a reused reference says nothing about the first purchase, so it's unknown.
 */
export function paybetaPurchaseOutcome(answer: Answer): ProviderOutcome {
  const body = obj(answer?.body)
  if (!answer || answer.status >= 500 || !body) return { kind: "no_answer" }
  const status = str(body.status)?.toLowerCase()
  const message = (str(body.message) ?? "").toLowerCase()
  if (status === "successful") {
    const data = obj(body.data)
    return data ? { kind: "delivered", delivery: paybetaDeliveryOf(data) } : { kind: "no_answer" }
  }
  if (status === "pending") return { kind: "pending" }
  // 409 "Duplicate transaction. An identical purchase was made in the last 5 minutes.": the same meter or number
  // and amount was bought moments ago; nothing new was bought (sandbox, 10 Dec)
  if (answer.status === 409 || /duplicate|identical purchase/.test(message))
    return { kind: "duplicate" }
  if (/insufficient|wallet balance/.test(message)) return { kind: "float_empty" }
  if (/reference/.test(message)) return { kind: "no_answer" }
  if (answer.status === 422) return { kind: "failed", code: "422", reason: "rejected" }
  if (status === "failed") return { kind: "failed", code: "failed", reason: "biller_failed" }
  return { kind: "no_answer" }
}

/** The outcome of `/v2/transaction/query`: 00 delivered, 01 pending, 02 failed, 99 not known. */
export function paybetaQueryOutcome(answer: Answer): ProviderOutcome {
  const body = obj(answer?.body)
  if (!answer || answer.status >= 500 || !body) return { kind: "no_answer" }
  const code = str(body.code)
  if (code === "00") {
    const data = obj(body.data)
    return data ? { kind: "delivered", delivery: paybetaDeliveryOf(data) } : { kind: "no_answer" }
  }
  if (code === "01") return { kind: "pending" }
  if (code === "02") return { kind: "failed", code: "02", reason: "biller_failed" }
  if (code === "99") return { kind: "unknown_id" }
  return { kind: "no_answer" }
}
