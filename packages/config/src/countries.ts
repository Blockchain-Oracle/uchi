/**
 * Where each kind of bill can be paid. Nigeria has every kind; airtime abroad comes from VTpass's
 * international list (read from its sandbox on 9 Dec 2026: Cameroon, Ghana, Rwanda, Eswatini; Yemen
 * left out as outside Africa).
 */
export const HOME_COUNTRY = "NG"

export const AIRTIME_ABROAD = ["GH", "CM", "RW", "SZ"] as const
export type AirtimeAbroadCountry = (typeof AIRTIME_ABROAD)[number]

export const COUNTRY_CURRENCY = {
  NG: "NGN",
  GH: "GHS",
  CM: "XAF",
  RW: "RWF",
  SZ: "SZL",
} as const
