import type { BillerId } from "@uchi/config"

/** Each biller's real logo (128 px squares in `public/logos`). Data plans share their network's logo. */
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
}

/** QDay's own mark (from its wiki), for "Built on Aevum". */
export const QDAY_LOGO = "/logos/qday.svg"
