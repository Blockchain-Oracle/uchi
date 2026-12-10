import type { BillerId } from "@uchi/config"

/** Each biller's real logo (128 px squares in `public/logos`). Data plans share their network's logo; airtime abroad
 * shows its country's flag, or its operator's logo where one operator sells it (BILLER_FLAG badges it). */
export const BILLER_LOGO: Record<BillerId, string> = {
  "ikeja-electric": "/logos/disco/ikedc.png",
  "eko-electric": "/logos/disco/ekedc.png",
  "abuja-electric": "/logos/disco/aedc.png",
  "kano-electric": "/logos/disco/kedco.png",
  "portharcourt-electric": "/logos/disco/phed.png",
  "jos-electric": "/logos/disco/jed.png",
  "kaduna-electric": "/logos/disco/kaedco.png",
  "enugu-electric": "/logos/disco/eedc.png",
  "ibadan-electric": "/logos/disco/ibedc.png",
  "benin-electric": "/logos/disco/bedc.png",
  "aba-electric": "/logos/disco/aba.png",
  "yola-electric": "/logos/disco/yedc.png",
  mtn: "/logos/mtn.png",
  airtel: "/logos/airtel.png",
  glo: "/logos/glo.png",
  etisalat: "/logos/9mobile.png",
  "mtn-data": "/logos/mtn.png",
  "airtel-data": "/logos/airtel.png",
  "glo-data": "/logos/glo.png",
  "etisalat-data": "/logos/9mobile.png",
  dstv: "/logos/dstv.png",
  gotv: "/logos/gotv.png",
  startimes: "/logos/startimes.png",
  showmax: "/logos/showmax.png",
  waec: "/logos/waec.png",
  jamb: "/logos/jamb.png",
  // airtime abroad: the country's flag (flag-icons, MIT; CREDITS.md)
  "airtime-gh": "/logos/mtn.png",
  "airtime-cm": "/logos/mtn.png",
  "airtime-rw": "/logos/mtn.png",
  "airtime-sz": "/logos/mtn.png",
  "airtime-ke": "/logos/flags/ke.svg",
  "airtime-ug": "/logos/flags/ug.svg",
  "airtime-tz": "/logos/flags/tz.svg",
  "airtime-za": "/logos/flags/za.svg",
  "airtime-zm": "/logos/flags/zm.svg",
  "airtime-mw": "/logos/flags/mw.svg",
}

/**
 * Wordmarks drawn on a plain field (most power companies, the exam boards, GOtv, T2), with that field's
 * colour. In a round frame they sit whole inside it on the same colour, never cropped. The rest
 * (MTN, Airtel, DStv, IBEDC's navy tile…) are full-colour tiles that fill the circle.
 */
const PLAIN_FIELD: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    Object.values(BILLER_LOGO)
      .filter((src) => src.startsWith("/logos/disco/") && src !== BILLER_LOGO["ibadan-electric"])
      .map((src) => [src, "#ffffff"]),
  ),
  "/logos/jamb.png": "#ffffff",
  "/logos/waec.png": "#ffffff",
  "/logos/gotv.png": "#ededed",
}

/** The plain field a wordmark logo is drawn on, or undefined for a full-colour tile. */
export function plainField(src: string): string | undefined {
  return PLAIN_FIELD[src]
}

/** QDay's own mark (from its wiki), for "Built on Aevum". */
export const QDAY_LOGO = "/logos/qday.svg"

/**
 * The AI apps that connect to Uchi, in their makers' own files: Claude's Spark from Anthropic's press kit,
 * OpenAI's Blossom from openai.com/brand (black, uncoloured, as its terms ask). `inset` sizes each mark
 * inside its white circle so they weigh the same: the Blossom fills under half its own canvas, so its file is drawn past the circle's edge (only empty canvas is clipped).
 */
export const AI_APP_LOGOS = [
  { src: "/logos/claude.svg", inset: "size-[58%]" },
  { src: "/logos/chatgpt.svg", inset: "size-[116%] max-w-none" },
] as const

/** Airtime abroad sold by one operator (MTN, through VTpass): its country's flag as a badge on the operator's logo. */
export const BILLER_FLAG: Partial<Record<BillerId, string>> = {
  "airtime-gh": "/logos/flags/gh.svg",
  "airtime-cm": "/logos/flags/cm.svg",
  "airtime-rw": "/logos/flags/rw.svg",
  "airtime-sz": "/logos/flags/sz.svg",
}
