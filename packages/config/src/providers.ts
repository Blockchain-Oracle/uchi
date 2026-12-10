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
} as const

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
