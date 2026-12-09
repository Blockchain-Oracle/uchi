/**
 * Every biller Uchi pays, by kind, with VTpass's service ids (read from its catalogue on 9 Dec 2026).
 * Minimums and maximums are read live from the catalogue, never from here.
 */

export const BILL_KINDS = ["electricity", "airtime", "data", "tv", "exam"] as const
export type BillKind = (typeof BILL_KINDS)[number]

export const NIGERIA_BILLERS = {
  electricity: [
    "ikeja-electric",
    "eko-electric",
    "abuja-electric",
    "kano-electric",
    "portharcourt-electric",
    "jos-electric",
    "kaduna-electric",
    "enugu-electric",
    "ibadan-electric",
    "benin-electric",
    "aba-electric",
    "yola-electric",
  ],
  airtime: ["mtn", "airtel", "glo", "etisalat"],
  data: ["mtn-data", "airtel-data", "glo-data", "etisalat-data"],
  tv: ["dstv", "gotv", "startimes", "showmax"],
  exam: ["waec", "jamb"],
} as const satisfies Record<BillKind, readonly string[]>

export type BillerId = (typeof NIGERIA_BILLERS)[BillKind][number]

/** VTpass's international airtime service, for the countries in `AIRTIME_ABROAD`. */
export const VTPASS_FOREIGN_AIRTIME = "foreign-airtime"
