/** Bill providers and their fixed rules. Keys live only in the worker's environment. */

export const VTPASS_BASE_URL = {
  sandbox: "https://sandbox.vtpass.com/api",
  live: "https://vtpass.com/api",
} as const

/**
 * VTpass request ids: 12 digits of Africa/Lagos time (`YYYYMMDDHHmm`), then our marker, then random
 * characters. The account is shared with another app, so our marker keeps every id unique to us.
 */
export const VTPASS_REQUEST_ID_TIME_ZONE = "Africa/Lagos"
export const VTPASS_REQUEST_ID_MARKER = "U"
export const VTPASS_REQUEST_ID_RANDOM_LENGTH = 11

/**
 * Provider day-one checks (9 Dec 2026): VTpass answers (name check, airtime and electricity delivered);
 * Reloadly refuses sign-ups from Nigeria; Fonbnk has no keys yet (its sandbox merchant awaits verification).
 */
export const PROVIDERS_ON = {
  vtpass: true,
  africastalking: true,
  fonbnk: false,
  reloadly: false,
  /** A second provider for Nigerian bills (10 Dec: VTpass's sandbox failed every name check and payment from 13:45). */
  paybeta: true,
} as const

/**
 * Paybeta (docs.paybeta.ng, read 10 Dec 2026): Nigerian airtime, data, electricity (all DisCos), DStv, GOtv,
 * StarTimes, JAMB and WAEC through one key in the `P-API-KEY` header. Every answer is `{ status: successful | failed |
 * pending, message, data }`; a pending one is settled by the webhook (HMAC-SHA256 of `data.reference` with the key,
 * in the `Signature` header) or by `POST /v2/transaction/query` (code 00 successful, 01 pending, 02 failed, 99 not
 * found; the docs ask for 2 minutes before requerying a pending one). Its sandbox's test numbers are VTpass's.
 */
export const PAYBETA_BASE_URL = {
  sandbox: "https://api.sandbox.paybeta.ng",
  live: "https://api.paybeta.ng",
} as const
/** How long each Paybeta call may take. A purchase that takes longer is asked about later, never sent again. */
export const PAYBETA_TIMEOUT_MS = {
  read: 10_000,
  validate: 35_000,
  purchase: 45_000,
  query: 15_000,
} as const
/**
 * Which provider sells each Nigerian bill kind; every other kind stays with VTpass. Paybeta took electricity and
 * airtime on 10 Dec 2026, when VTpass's sandbox failed every name check and payment from 13:45 and Paybeta's sandbox
 * checked its test meter and delivered a token in under a second. A payment keeps the provider its attempt was sent
 * to: the attempt's body says which (`via`), so changing this never strands one already on its way.
 */
export const NG_BILLS_VIA: { electricity: "paybeta" | "vtpass"; airtime: "paybeta" | "vtpass" } = {
  electricity: "paybeta",
  airtime: "paybeta",
}
/** Who sells this Nigerian bill kind now: shared by the server and the Pay screen (Paybeta sends no text message). */
export const ngBillVia = (kind: keyof typeof NG_BILLS_VIA): "paybeta" | "vtpass" =>
  PROVIDERS_ON.paybeta ? NG_BILLS_VIA[kind] : "vtpass"
/**
 * Paybeta's smallest purchase, in kobo: electricity "The amount field must be at least 1000" (sandbox, 10 Dec; the
 * name check's own `minimumAmount` there is test data: ₦1,100 bought on a meter it said needed ₦4,318.90).
 */
export const PAYBETA_MIN_KOBO = { electricity: 100_000n, airtime: 5_000n } as const
/** Paybeta's airtime service for each of our airtime billers (docs: mtn_vtu, glo_vtu, airtel_vtu, 9mobile_vtu). */
export const PAYBETA_AIRTIME: Record<string, string> = {
  mtn: "mtn_vtu",
  glo: "glo_vtu",
  airtel: "airtel_vtu",
  etisalat: "9mobile_vtu",
}
/** The webhook's sending address, from the docs, for the operator's own checks (the signature is what's trusted). */
export const PAYBETA_WEBHOOK_IP = "162.35.180.57"

/** How long each VTpass call may take. A pay that takes longer is asked about later, never sent again. */
export const VTPASS_TIMEOUT_MS = {
  read: 10_000,
  verify: 12_000,
  pay: 45_000,
  requery: 15_000,
} as const
/** Paycrest's public rate: what the top provider pays in naira for one dollar (USDC), for a 10-dollar order. */
export const PAYCREST_RATE_URL = "https://api.paycrest.io/v1/rates/USDC/10/NGN"
export const PAYCREST_TIMEOUT_MS = 8_000

/**
 * Africa's Talking airtime (research/providers.md §9; sandbox checked 9 and 10 Dec 2026). `send` answers each number
 * `Sent` (not yet delivered) or `Failed`; the outcome arrives by the status callback, with `query/transaction/find`
 * as the check. Every send carries an `Idempotency-Key`: a resend with the same key is refused as a duplicate, so a
 * lost answer is never sent again.
 */
export const AFRICASTALKING_BASE_URL = {
  sandbox: "https://api.sandbox.africastalking.com",
  live: "https://api.africastalking.com",
} as const
export const AFRICASTALKING_TIMEOUT_MS = { send: 30_000, find: 10_000 } as const

/**
 * USD rates for the currencies Africa's Talking sells in: ExchangeRate-API's open endpoint, a reference rate updated
 * once a day (its terms ask for a link back, shown beside the rate).
 */
export const EXCHANGE_RATE_URL = "https://open.er-api.com/v6/latest/USD"
export const EXCHANGE_RATE_HOME = "https://www.exchangerate-api.com"
export const EXCHANGE_RATE_TIMEOUT_MS = 8_000
/** VTpass's public international airtime catalogue, read for its naira rates (the sandbox lists none). */
export const VTPASS_PUBLIC_CATALOGUE_URL = "https://vtpass.com/api"
/** Its answer is sometimes empty for a moment: ask up to this many times, this far apart. */
export const VTPASS_CATALOGUE_TRIES = 4
export const VTPASS_CATALOGUE_RETRY_MS = 2_000
