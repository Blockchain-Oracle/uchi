/**
 * Every biller Uchi pays, by kind, with VTpass's service ids (read from its catalogue on 9 Dec 2026).
 * Minimums and maximums are read live from the catalogue, never from here.
 */

export const BILL_KINDS = [
  "electricity",
  "airtime",
  "data",
  "tv",
  "exam",
  "airtime-abroad",
] as const
export type BillKind = (typeof BILL_KINDS)[number]
/** The kinds Nigeria's billers sell through VTpass's domestic catalogue. */
export type HomeKind = Exclude<BillKind, "airtime-abroad">
export const HOME_KINDS = BILL_KINDS.filter((k): k is HomeKind => k !== "airtime-abroad")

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
} as const satisfies Record<HomeKind, readonly string[]>

/** Every biller by kind: Nigeria's, and airtime abroad by country (`countries.ts` holds each country's rules). */
export const BILLERS = {
  ...NIGERIA_BILLERS,
  "airtime-abroad": [
    "airtime-gh",
    "airtime-cm",
    "airtime-rw",
    "airtime-sz",
    "airtime-ke",
    "airtime-ug",
    "airtime-tz",
    "airtime-za",
    "airtime-zm",
    "airtime-mw",
  ],
} as const satisfies Record<BillKind, readonly string[]>

export type BillerId = (typeof BILLERS)[BillKind][number]

/** Kinds an auto top-up can't run: exam PINs are bought once, and airtime abroad is priced per payment. */
export const NO_SCHEDULE_KINDS: readonly string[] = ["exam", "airtime-abroad"] satisfies BillKind[]

/** VTpass's international airtime service, for the countries in `AIRTIME_ABROAD` that VTpass serves. */
export const VTPASS_FOREIGN_AIRTIME = "foreign-airtime"
/** VTpass's product type for a mobile top-up (as against 4, mobile data). */
export const VTPASS_FOREIGN_TOPUP_TYPE = "1"
/** The product name VTpass echoes for international airtime. */
export const VTPASS_FOREIGN_PRODUCT_NAME = "International Airtime"

/**
 * The states and towns each power company serves, for "Search by state or area" (each DisCo's published franchise
 * area). Searched as plain text; never shown as a claim about a meter.
 */
export const DISCO_AREAS: Readonly<
  Record<(typeof NIGERIA_BILLERS)["electricity"][number], string>
> = {
  "ikeja-electric": "Lagos Ikeja Ikorodu Oshodi Abule Egba Akowonjo Ikotun Shomolu Alimosho Ojodu",
  "eko-electric":
    "Lagos Lekki Ajah Victoria Island Ikoyi Apapa Festac Ojo Agbara Lagos Island Mushin Ibeju",
  "abuja-electric": "Abuja FCT Niger Kogi Nasarawa Minna Lokoja Lafia Gwagwalada Kubwa",
  "kano-electric": "Kano Jigawa Katsina Dutse",
  "portharcourt-electric": "Port Harcourt Rivers Bayelsa Cross River Akwa Ibom Calabar Uyo Yenagoa",
  "jos-electric": "Jos Plateau Bauchi Benue Gombe Makurdi",
  "kaduna-electric": "Kaduna Kebbi Sokoto Zamfara Zaria Birnin Kebbi Gusau",
  "enugu-electric": "Enugu Anambra Imo Abia Ebonyi Owerri Awka Onitsha Abakaliki Umuahia",
  "ibadan-electric": "Ibadan Oyo Ogun Osun Kwara Abeokuta Osogbo Ilorin Ogbomosho",
  "benin-electric": "Benin Edo Delta Ondo Ekiti Warri Asaba Akure Ado Ekiti",
  "aba-electric": "Aba Abia Ariaria",
  "yola-electric": "Yola Adamawa Taraba Borno Yobe Maiduguri Jalingo Damaturu",
}

/**
 * Which network a Nigerian number starts on (NCC's number blocks). A ported number keeps its old prefix, so the
 * network is only suggested: "Not MTN? Change".
 */
export const NETWORK_PREFIXES: Readonly<
  Record<"mtn" | "airtel" | "glo" | "etisalat", readonly string[]>
> = {
  mtn: [
    "0803",
    "0806",
    "0703",
    "0706",
    "0813",
    "0816",
    "0810",
    "0814",
    "0903",
    "0906",
    "0913",
    "0916",
    "0704",
    "07025",
    "07026",
  ],
  airtel: ["0802", "0808", "0708", "0812", "0701", "0902", "0907", "0901", "0912", "0904"],
  glo: ["0805", "0807", "0705", "0815", "0811", "0905", "0915"],
  etisalat: ["0809", "0818", "0817", "0909", "0908"],
}

/** The network a number's prefix belongs to, or null when the prefix is unknown (test lines among them). */
export function networkFor(number: string): keyof typeof NETWORK_PREFIXES | null {
  for (const [network, prefixes] of Object.entries(NETWORK_PREFIXES)) {
    if (prefixes.some((p) => number.startsWith(p))) return network as keyof typeof NETWORK_PREFIXES
  }
  return null
}
