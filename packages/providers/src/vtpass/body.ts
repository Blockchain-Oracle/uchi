/**
 * The `pay` body for each product (research/providers.md §1.6). Every body carries `request_id`, `serviceID` and
 * `phone` (where VTpass texts tokens and PINs). Exam `amount` is the unit price: VTpass multiplies by `quantity`
 * (Todoku lesson 6). Amounts go as naira numbers printed from kobo, never through a float sum.
 */
import { SUPPORT_EMAIL, VTPASS_FOREIGN_AIRTIME, VTPASS_FOREIGN_TOPUP_TYPE } from "@uchi/config"
import { KOBO_PER_NAIRA } from "@uchi/core"

export type BillRequest =
  | {
      kind: "electricity"
      serviceId: string
      meter: string
      meterType: "prepaid" | "postpaid"
      kobo: bigint
      phone: string
    }
  | { kind: "airtime"; serviceId: string; phone: string; kobo: bigint }
  | { kind: "data"; serviceId: string; phone: string; variationCode: string }
  | { kind: "tv-renew"; serviceId: string; smartcard: string; kobo: bigint; phone: string }
  | {
      kind: "tv-change"
      serviceId: string
      smartcard: string
      variationCode: string
      phone: string
    }
  | { kind: "showmax"; serviceId: string; phone: string; variationCode: string }
  | {
      kind: "waec"
      serviceId: string
      variationCode: string
      quantity: number
      unitKobo: bigint
      phone: string
    }
  | { kind: "jamb"; serviceId: string; profileId: string; variationCode: string; phone: string }
  /** VTpass international airtime: `kobo` is hundredths of the local currency; `phone` has the calling code. */
  | {
      kind: "foreign-airtime"
      serviceId: string
      phone: string
      countryCode: string
      operatorId: string
      variationCode: string
      kobo: bigint
    }
  /** Africa's Talking airtime: `kobo` is hundredths of `currency`; `phone` has the calling code, without "+". */
  | { kind: "at-airtime"; serviceId: string; phone: string; currency: string; kobo: bigint }

/** "500" for ₦500, "500.5" for ₦500.50, as a JSON number. */
export function nairaNumber(kobo: bigint): number {
  const whole = kobo / KOBO_PER_NAIRA
  const k = kobo % KOBO_PER_NAIRA
  return Number(k === 0n ? whole.toString() : `${whole}.${k.toString().padStart(2, "0")}`)
}

export function payBody(requestId: string, r: BillRequest): Record<string, unknown> {
  const base = { request_id: requestId, serviceID: r.serviceId }
  switch (r.kind) {
    case "electricity":
      return {
        ...base,
        billersCode: r.meter,
        variation_code: r.meterType,
        amount: nairaNumber(r.kobo),
        phone: r.phone,
      }
    case "airtime":
      return { ...base, amount: nairaNumber(r.kobo), phone: r.phone }
    case "data":
      return { ...base, billersCode: r.phone, variation_code: r.variationCode, phone: r.phone }
    case "tv-renew":
      return {
        ...base,
        billersCode: r.smartcard,
        subscription_type: "renew",
        amount: nairaNumber(r.kobo),
        phone: r.phone,
      }
    case "tv-change":
      return {
        ...base,
        billersCode: r.smartcard,
        subscription_type: "change",
        variation_code: r.variationCode,
        quantity: 1,
        phone: r.phone,
      }
    case "showmax":
      return { ...base, billersCode: r.phone, variation_code: r.variationCode, phone: r.phone }
    case "waec":
      return {
        ...base,
        variation_code: r.variationCode,
        quantity: r.quantity,
        amount: nairaNumber(r.unitKobo),
        phone: r.phone,
      }
    case "jamb":
      return { ...base, billersCode: r.profileId, variation_code: r.variationCode, phone: r.phone }
    case "foreign-airtime":
      // `amount` is in the local currency; VTpass charges `variation_rate` naira for each unit
      return {
        request_id: requestId,
        serviceID: VTPASS_FOREIGN_AIRTIME,
        billersCode: r.phone,
        variation_code: r.variationCode,
        amount: nairaNumber(r.kobo),
        phone: r.phone,
        operator_id: r.operatorId,
        country_code: r.countryCode,
        product_type_id: VTPASS_FOREIGN_TOPUP_TYPE,
        email: SUPPORT_EMAIL,
      }
    case "at-airtime":
      // Africa's Talking's body (its username is added as it's sent); our request id goes as `Idempotency-Key`
      return { recipients: [{ phoneNumber: `+${r.phone}`, amount: atAmount(r.currency, r.kobo) }] }
  }
}

/** "KES 100.00": Africa's Talking's amount, the currency code, a space and the value. */
export function atAmount(currency: string, kobo: bigint): string {
  return `${currency} ${(kobo / 100n).toString()}.${(kobo % 100n).toString().padStart(2, "0")}`
}

/** The number VTpass charges, as it echoes it back in `unique_element`. */
export function chargedNumber(r: BillRequest): string {
  switch (r.kind) {
    case "electricity":
      return r.meter
    case "airtime":
    case "data":
    case "showmax":
    case "foreign-airtime":
    case "at-airtime":
      return r.phone
    case "tv-renew":
    case "tv-change":
      return r.smartcard
    case "jamb":
      return r.profileId
    case "waec":
      return r.phone
  }
}
