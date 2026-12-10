/**
 * Where each kind of bill can be paid. Nigeria has every kind; airtime abroad goes to ten more African countries
 * (acceptance/S06.md D-S06-17):
 * - **VTpass international airtime** for Ghana, Cameroon, Rwanda and Eswatini: MTN, the one operator VTpass's sandbox
 *   lists in each (read 10 Dec 2026; the live list has the same operator ids). The price is VTpass's own: naira per
 *   unit of the local currency (`variation_rate`, read from its public catalogue), then our naira rate.
 * - **Africa's Talking** for Kenya, Uganda, Tanzania, South Africa, Zambia and Malawi (Fonbnk still has no keys).
 *   It picks the network from the number. Its limits are the range every network in the country takes
 *   (developers.africastalking.com/docs/airtime/sending, read 10 Dec 2026); the dollars come from a published rate.
 */
export const HOME_COUNTRY = "NG"

export type AbroadProvider = "vtpass" | "africastalking"

type Abroad = {
  serviceId: string
  currency: string
  /** The country's calling code: a number abroad is stored as these digits, then the local number. */
  prefix: string
  /** The local number's length, after the calling code and without a leading 0. */
  localDigits: number
  provider: AbroadProvider
  /** VTpass's operator id (MTN) for this country. */
  vtpassOperator?: string
  /** Africa's Talking's limits in whole units of the local currency. */
  min?: number
  max?: number
  /** Amounts offered as one tap, in whole units, from the smallest the country takes (test dollars are cents). */
  presets: readonly number[]
  /** A number in the country's mobile range offered on the test system (which delivers to no real phone). */
  sample: string
}

export const AIRTIME_ABROAD = {
  GH: {
    serviceId: "airtime-gh",
    currency: "GHS",
    prefix: "233",
    localDigits: 9,
    provider: "vtpass",
    vtpassOperator: "5",
    presets: [1, 2, 5, 10],
    sample: "233240000000",
  },
  CM: {
    serviceId: "airtime-cm",
    currency: "XAF",
    prefix: "237",
    localDigits: 9,
    provider: "vtpass",
    vtpassOperator: "4",
    presets: [100, 200, 500, 1_000],
    sample: "237670000000",
  },
  RW: {
    serviceId: "airtime-rw",
    currency: "RWF",
    prefix: "250",
    localDigits: 9,
    provider: "vtpass",
    vtpassOperator: "2",
    presets: [100, 200, 500, 1_000],
    sample: "250780000000",
  },
  SZ: {
    serviceId: "airtime-sz",
    currency: "SZL",
    prefix: "268",
    localDigits: 8,
    provider: "vtpass",
    vtpassOperator: "3",
    presets: [5, 10, 20, 50],
    sample: "26876000000",
  },
  KE: {
    serviceId: "airtime-ke",
    currency: "KES",
    prefix: "254",
    localDigits: 9,
    provider: "africastalking",
    min: 5,
    max: 5_000,
    presets: [10, 20, 50, 100],
    sample: "254711000000",
  },
  UG: {
    serviceId: "airtime-ug",
    currency: "UGX",
    prefix: "256",
    localDigits: 9,
    provider: "africastalking",
    min: 500,
    max: 200_000,
    presets: [500, 1_000, 2_000, 5_000],
    sample: "256770000000",
  },
  TZ: {
    serviceId: "airtime-tz",
    currency: "TZS",
    prefix: "255",
    localDigits: 9,
    provider: "africastalking",
    min: 500,
    max: 200_000,
    presets: [500, 1_000, 2_000, 5_000],
    sample: "255750000000",
  },
  ZA: {
    serviceId: "airtime-za",
    currency: "ZAR",
    prefix: "27",
    localDigits: 9,
    provider: "africastalking",
    min: 5,
    max: 1_000,
    presets: [5, 10, 20, 50],
    sample: "27820000000",
  },
  ZM: {
    serviceId: "airtime-zm",
    currency: "ZMW",
    prefix: "260",
    localDigits: 9,
    provider: "africastalking",
    min: 5,
    max: 1_000,
    presets: [5, 10, 20, 50],
    sample: "260970000000",
  },
  MW: {
    serviceId: "airtime-mw",
    currency: "MWK",
    prefix: "265",
    localDigits: 9,
    provider: "africastalking",
    min: 368,
    max: 30_000,
    presets: [400, 1_000, 2_000, 5_000],
    sample: "265990000000",
  },
} as const satisfies Record<string, Abroad>

export type AbroadCountry = keyof typeof AIRTIME_ABROAD
export const ABROAD_COUNTRIES = Object.keys(AIRTIME_ABROAD) as AbroadCountry[]
export const ABROAD_SERVICE_IDS = ABROAD_COUNTRIES.map((c) => AIRTIME_ABROAD[c].serviceId)

/** The country an abroad biller serves, with its rules; null for Nigeria's billers. */
export function abroadOf(serviceId: string): (Abroad & { country: AbroadCountry }) | null {
  for (const country of ABROAD_COUNTRIES) {
    const a: Abroad = AIRTIME_ABROAD[country]
    if (a.serviceId === serviceId) return { ...a, country }
  }
  return null
}

/** The currency a biller's amounts are in: naira, or the country's own for airtime abroad. */
export const currencyOf = (serviceId: string | null | undefined): string =>
  (serviceId && abroadOf(serviceId)?.currency) || "NGN"
