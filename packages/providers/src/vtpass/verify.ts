/**
 * The name check (`merchant-verify`): who the meter, smartcard or profile belongs to. A wrong number still answers
 * `000` with `WrongBillersCode` or an `error` field; any other code says nothing about the number, so it is
 * "couldn't check", never "not found" (research/providers.md §1.5; Todoku lesson 9 on field-name drift).
 */
import { koboFromProvider } from "@uchi/core"
import type { Answer } from "./client.ts"
import { clean } from "./outcome.ts"

export type NameCheck =
  | {
      kind: "found"
      name: string
      address: string | null
      /** What the customer owes, in kobo, when the biller says. */
      owesKobo: bigint | null
      /** The smallest purchase the biller takes for this customer, in kobo. */
      minimumKobo: bigint | null
      meterType: string | null
      /** TV: ACTIVE, SUSPENDED… */
      status: string | null
      dueDate: string | null
      bouquet: string | null
      /** TV: the price to renew the current bouquet, only when the biller gives it. */
      renewalKobo: bigint | null
      canVend: boolean
    }
  | { kind: "not_found" }
  | { kind: "unavailable" }
  /** VTpass itself failed: an HTTP 5xx or its 083 SYSTEM ERROR, which says nothing about the number or the biller. */
  | { kind: "provider-down" }

type Json = Record<string, unknown>

/** The first non-empty value among keys, matched without regard to case or underscores. */
function field(content: Json, ...names: string[]): string | null {
  const wanted = names.map((n) => n.toLowerCase().replace(/_/g, ""))
  for (const [k, v] of Object.entries(content)) {
    if (wanted.includes(k.toLowerCase().replace(/_/g, ""))) {
      const c = clean(v)
      if (c) return c
    }
  }
  return null
}

function kobo(v: string | null): bigint | null {
  if (v === null) return null
  try {
    const k = koboFromProvider(v.replace(/[₦,\s]/g, ""))
    return k
  } catch {
    return null
  }
}

/** VTpass's own system failed this call (an HTTP 5xx, or code 083 "SYSTEM ERROR"), whatever was asked. */
export function vtpassFailed(answer: Answer): boolean {
  if (!answer) return false
  const code = String((answer.body as Json | null)?.code ?? "")
  return answer.status >= 500 || code === "083"
}

export function nameCheckOf(answer: Answer): NameCheck {
  const body = answer?.body as Json | null
  if (vtpassFailed(answer)) return { kind: "provider-down" }
  if (!answer || !body || typeof body !== "object") return { kind: "unavailable" }
  if (String(body.code) !== "000") return { kind: "unavailable" }
  const content = (body.content ?? {}) as Json
  if (content.WrongBillersCode === true || typeof content.error === "string")
    return { kind: "not_found" }
  const name = field(content, "Customer_Name", "customerName", "name")
  if (!name) return { kind: "not_found" }
  const min = kobo(
    field(content, "Min_Purchase_Amount", "Minimum_Amount", "minimium_amount", "minimumAmount"),
  )
  const canVend = field(content, "Can_Vend")
  return {
    kind: "found",
    name,
    address: field(content, "Address", "customerAddress"),
    owesKobo: kobo(field(content, "Customer_Arrears", "Outstanding", "arrears")),
    minimumKobo: min !== null && min > 0n ? min : null,
    meterType: field(content, "Meter_Type", "meterType"),
    status: field(content, "Status"),
    dueDate: field(content, "Due_Date", "dueDate"),
    bouquet: field(content, "Current_Bouquet", "currentBouquet"),
    renewalKobo: kobo(field(content, "Renewal_Amount", "renewalAmount")),
    canVend: canVend === null || canVend.toLowerCase() !== "no",
  }
}
