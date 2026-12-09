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
  fonbnk: false,
  reloadly: false,
} as const
