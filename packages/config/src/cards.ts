/**
 * The card: the issuer, the gateway's clock and the test network's purchase sizes. Research and the live check:
 * `context/10-build/research/cards.md`.
 */

/** Lithic's API, by environment. The entry runs on the test system only. */
export const LITHIC_API = {
  sandbox: "https://sandbox.lithic.com/v1",
  live: "https://api.lithic.com/v1",
} as const
export type LithicEnv = keyof typeof LITHIC_API

/** Where the gateway answers on the app's host (Lithic's approval address is `${this}/authorize`). */
export const CARD_GATEWAY_PREFIX = "/api/cards/lithic"

/** Lithic waits 6 s for an answer; we decide within this, mined hold or decline. */
export const CARD_DECIDE_MS = 4_500
/** The gateway's own port inside its container. */
export const CARD_GATEWAY_PORT = 3500
