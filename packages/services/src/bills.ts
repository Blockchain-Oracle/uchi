/**
 * A bill as asked (packages/api BillAsk) turned into exactly what VTpass will be sent and what must come back:
 * the request body's terms, the gross naira, the quantity, the secret a delivery must carry, and whether the number
 * has a name check (acceptance/S02.md D-S02-23). Plans and prices come from the catalogue.
 */
import type { BillAsk } from "@uchi/api"
import {
  ALL_TEST_NUMBERS,
  abroadOf,
  BILLERS,
  ngBillVia,
  TEST_CONTACT_PHONE,
  TEST_NUMBERS_WITHOUT_NAME_CHECK,
  VTPASS_FOREIGN_PRODUCT_NAME,
} from "@uchi/config"
import type { ConditionId, SecretNeeded } from "@uchi/core"
import type { Db } from "@uchi/db"
import { tMaybe } from "@uchi/i18n"
import { AT_PRODUCT_NAME, type BillRequest } from "@uchi/providers"
import { plansFor, serviceRow, variationRow } from "./catalogue.ts"

export type Bill = {
  request: BillRequest
  /** Gross naira, in kobo: what the receipt says and what VTpass must echo. */
  kobo: bigint
  quantity: number
  secret: SecretNeeded
  /** VTpass's own product name, from the catalogue (it echoes it as `product_name`). */
  productName: string
  /** The plan bought, by its catalogue name (data, TV change, Showmax, exams); null for typed amounts. */
  planName: string | null
  /** The name check this number gets. */
  check: { kind: "verify"; type: string | undefined } | { kind: "none" } | { kind: "test-number" }
  testNumber: boolean
}

export type BillProblem =
  | { kind: "condition"; id: ConditionId; values: Record<string, string> }
  /** The ask is missing a field this product needs: a bad request, not a condition to show. */
  | { kind: "invalid"; field: "variant" | "kobo" | "phone" | "plan" | "number" }
/** A biller as people know it ("Ikeja Electric"), never VTpass's product name ("Ikeja Electric Payment - IKEDC"). */
export const billerLabel = (serviceId: string): string => tMaybe(`biller.${serviceId}`) ?? serviceId

const problem = (id: ConditionId, values: Record<string, string> = {}): BillProblem => ({
  kind: "condition",
  id,
  values,
})
const invalid = (field: "variant" | "kobo" | "phone" | "plan" | "number"): BillProblem => ({
  kind: "invalid",
  field,
})

const inKind = (kind: keyof typeof BILLERS, serviceId: string) =>
  (BILLERS[kind] as readonly string[]).includes(serviceId)

/** Where VTpass texts the token: the payer's phone, or the sandbox's success line on a test number. */
const contact = (ask: BillAsk) =>
  ask.phone ?? (ALL_TEST_NUMBERS.includes(ask.number) ? TEST_CONTACT_PHONE : null)

export async function resolveBill(db: Db, ask: BillAsk): Promise<Bill | BillProblem> {
  if (!inKind(ask.kind, ask.serviceId)) return problem("biller-unavailable")
  const service = await serviceRow(db, ask.serviceId)
  if (!service) return problem("biller-unavailable")
  // switched off by an operator, who always says why (ops.ts): the payer sees the same reason as /status
  if (!service.on)
    return problem(service.offReason ? "biller-off" : "biller-unavailable", {
      biller: billerLabel(ask.serviceId),
      reason: service.offReason ?? "",
    })
  const testNumber = ALL_TEST_NUMBERS.includes(ask.number)
  const noCheck = TEST_NUMBERS_WITHOUT_NAME_CHECK.includes(ask.number)
  const verify = (type?: string): Bill["check"] =>
    noCheck ? { kind: "test-number" } : { kind: "verify", type }
  const plan = async () => {
    if (!ask.plan) return null // checked by each kind below
    return variationRow(db, ask.serviceId, ask.plan)
  }
  const kobo = ask.kobo ? BigInt(ask.kobo) : null
  const base = { productName: service.name, planName: null, testNumber }
  const phone = contact(ask)

  switch (ask.kind) {
    case "electricity": {
      const meterType =
        ask.variant === "postpaid" ? "postpaid" : ask.variant === "prepaid" ? "prepaid" : null
      if (!meterType) return invalid("variant")
      if (kobo === null) return invalid("kobo")
      // VTpass texts the token to a phone; Paybeta takes none (the token is on the receipt)
      if (!phone && ngBillVia("electricity") === "vtpass") return invalid("phone")
      return {
        ...base,
        request: {
          kind: "electricity",
          serviceId: ask.serviceId,
          meter: ask.number,
          meterType,
          kobo,
          phone: phone ?? "",
        },
        kobo,
        quantity: 1,
        secret: meterType === "prepaid" ? "token" : "none",
        check: verify(meterType),
      }
    }
    case "airtime": {
      if (kobo === null) return invalid("kobo")
      return {
        ...base,
        request: { kind: "airtime", serviceId: ask.serviceId, phone: ask.number, kobo },
        kobo,
        quantity: 1,
        secret: "none",
        check: { kind: "none" },
      }
    }
    case "airtime-abroad": {
      // `kobo` is hundredths of the country's currency, in whole units; the number carries the calling code
      const a = abroadOf(ask.serviceId)
      if (!a) return problem("biller-unavailable")
      if (kobo === null || kobo % 100n !== 0n) return invalid("kobo")
      const fits =
        ask.number.startsWith(a.prefix) && ask.number.length === a.prefix.length + a.localDigits
      if (!fits && !testNumber) return invalid("number")
      const common = { ...base, kobo, quantity: 1, secret: "none" as const }
      if (a.provider === "africastalking") {
        return {
          ...common,
          productName: AT_PRODUCT_NAME,
          request: {
            kind: "at-airtime",
            serviceId: ask.serviceId,
            phone: ask.number,
            currency: a.currency,
            kobo,
          },
          check: { kind: "none" },
        }
      }
      const topup = (await plansFor(db, ask.serviceId)).find((v) => !v.fixed)
      if (!topup || !a.vtpassOperator) return problem("biller-unavailable")
      return {
        ...common,
        productName: VTPASS_FOREIGN_PRODUCT_NAME,
        request: {
          kind: "foreign-airtime",
          serviceId: ask.serviceId,
          phone: ask.number,
          countryCode: a.country,
          operatorId: a.vtpassOperator,
          variationCode: topup.code,
          kobo,
        },
        check: { kind: "none" },
      }
    }
    case "data": {
      const p = await plan()
      if (!p) return problem("provider-terms-changed")
      return {
        ...base,
        request: {
          kind: "data",
          serviceId: ask.serviceId,
          phone: ask.number,
          variationCode: p.code,
        },
        kobo: p.kobo,
        planName: p.name,
        quantity: 1,
        secret: "none",
        check: { kind: "none" },
      }
    }
    case "tv": {
      if (ask.serviceId === "showmax") {
        const p = await plan()
        if (!p) return problem("provider-terms-changed")
        return {
          ...base,
          request: {
            kind: "showmax",
            serviceId: ask.serviceId,
            phone: ask.number,
            variationCode: p.code,
          },
          kobo: p.kobo,
          planName: p.name,
          quantity: 1,
          secret: "voucher",
          check: { kind: "none" },
        }
      }
      if (!phone) return invalid("phone")
      if (ask.variant === "renew") {
        if (kobo === null) return invalid("kobo")
        return {
          ...base,
          request: {
            kind: "tv-renew",
            serviceId: ask.serviceId,
            smartcard: ask.number,
            kobo,
            phone,
          },
          kobo,
          quantity: 1,
          secret: "none",
          check: verify(),
        }
      }
      const p = await plan()
      if (!p) return problem("provider-terms-changed")
      return {
        ...base,
        request: {
          kind: "tv-change",
          serviceId: ask.serviceId,
          smartcard: ask.number,
          variationCode: p.code,
          phone,
        },
        kobo: p.kobo,
        planName: p.name,
        quantity: 1,
        secret: "none",
        check: verify(),
      }
    }
    case "exam": {
      const p = await plan()
      if (!p) return problem("provider-terms-changed")
      if (ask.serviceId === "waec") {
        const quantity = ask.quantity ?? 1
        if (!phone) return invalid("phone")
        return {
          ...base,
          // WAEC's number is the phone the PINs are texted to
          request: {
            kind: "waec",
            serviceId: ask.serviceId,
            variationCode: p.code,
            quantity,
            unitKobo: p.kobo,
            phone,
          },
          kobo: p.kobo * BigInt(quantity),
          planName: p.name,
          quantity,
          secret: "cards",
          check: { kind: "none" },
        }
      }
      if (!phone) return invalid("phone")
      return {
        ...base,
        request: {
          kind: "jamb",
          serviceId: ask.serviceId,
          profileId: ask.number,
          variationCode: p.code,
          phone,
        },
        kobo: p.kobo,
        planName: p.name,
        quantity: 1,
        secret: "pin",
        // the profile check needs the PIN type (UTME or Direct Entry)
        check: verify(p.code),
      }
    }
  }
}

export const isProblem = (b: Bill | BillProblem): b is BillProblem => !("request" in b)
