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
