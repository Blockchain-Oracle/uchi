/**
 * The rates airtime abroad is priced at (acceptance/S06.md D-S06-17), both read from public endpoints with no key:
 * - VTpass's international airtime catalogue: for an operator, its flexible top-up (the range of local units it takes)
 *   and `variation_rate`, the naira VTpass charges for each unit. The sandbox lists none, so the live catalogue is read.
 * - ExchangeRate-API's open rates: local units per dollar, once a day, for the currencies Africa's Talking sells in.
 */
import {
  EXCHANGE_RATE_TIMEOUT_MS,
  EXCHANGE_RATE_URL,
  VTPASS_FOREIGN_AIRTIME,
  VTPASS_FOREIGN_TOPUP_TYPE,
  VTPASS_PUBLIC_CATALOGUE_URL,
  VTPASS_TIMEOUT_MS,
} from "@uchi/config"
import { parseRate, type Rate } from "@uchi/core"

/** A decimal from an answer ("132.23", 132.23) as an exact rate, to at most 6 decimals; null if it isn't one. */
function rateOf(v: unknown): Rate | null {
  const n = typeof v === "string" ? Number(v) : v
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return null
  try {
    return parseRate(n.toFixed(6).replace(/\.?0+$/, ""))
  } catch {
    return null
  }
}

export type ForeignTopup = {
  code: string
  currency: string
  /** Whole units of the local currency. */
  min: number
  max: number
  /** Naira per unit of the local currency. */
  ngnPerUnit: Rate
}

/** The operator's flexible top-up from VTpass's live catalogue; null when it sells none (or didn't answer). */
export async function readForeignTopup(operatorId: string): Promise<ForeignTopup | null> {
  const q = new URLSearchParams({
    serviceID: VTPASS_FOREIGN_AIRTIME,
    operator_id: operatorId,
    product_type_id: VTPASS_FOREIGN_TOPUP_TYPE,
  })
  try {
    const res = await fetch(`${VTPASS_PUBLIC_CATALOGUE_URL}/service-variations?${q}`, {
      signal: AbortSignal.timeout(VTPASS_TIMEOUT_MS.read),
    })
    if (!res.ok) return null
    const body = (await res.json()) as {
      content?: {
        currency?: unknown
        variations?: {
          variation_code?: unknown
          fixedPrice?: unknown
          variation_amount_min?: unknown
          variation_amount_max?: unknown
          variation_rate?: unknown
        }[]
      }
    }
    const currency = body.content?.currency
    const flex = body.content?.variations?.find((v) => v.fixedPrice === "No")
    const ngnPerUnit = rateOf(flex?.variation_rate)
    const min = Number(flex?.variation_amount_min)
    const max = Number(flex?.variation_amount_max)
    if (typeof currency !== "string" || !flex || !ngnPerUnit) return null
    if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max < min) return null
    return {
      code: String(flex.variation_code),
      currency,
      min: Math.ceil(min),
      max: Math.floor(max),
      ngnPerUnit,
    }
  } catch {
    return null
  }
}

export type UsdRates = { rates: Map<string, Rate>; at: Date }

/** Local units per dollar for each currency asked for, as published (its own update time kept). */
export async function readUsdRates(currencies: readonly string[]): Promise<UsdRates | null> {
  try {
    const res = await fetch(EXCHANGE_RATE_URL, {
      signal: AbortSignal.timeout(EXCHANGE_RATE_TIMEOUT_MS),
    })
    if (!res.ok) return null
    const body = (await res.json()) as {
      result?: string
      time_last_update_unix?: number
      rates?: Record<string, unknown>
    }
    if (body.result !== "success" || !body.rates || !body.time_last_update_unix) return null
    const rates = new Map<string, Rate>()
    for (const c of currencies) {
      const r = rateOf(body.rates[c])
      if (r) rates.set(c, r)
    }
    return { rates, at: new Date(body.time_last_update_unix * 1000) }
  } catch {
    return null
  }
}
