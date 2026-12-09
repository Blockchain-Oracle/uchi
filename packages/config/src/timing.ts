/** Every interval Uchi waits on, in milliseconds. */
export const SECOND = 1_000
export const MINUTE = 60 * SECOND
export const HOUR = 60 * MINUTE

/** A quote holds its price this long. */
export const QUOTE_TTL_MS = 60 * SECOND
/** A pay link's quote holds while the family member pays. */
export const LINK_QUOTE_TTL_MS = 10 * MINUTE
/** A pay link stays open this long. */
export const LINK_TTL_MS = 72 * HOUR
/** The biller has this long after funding to deliver; then anyone can refund. */
export const DELIVERY_WINDOW_MS = 30 * MINUTE

/** Name checks for the same number are answered from one call for this long. */
export const NAME_CHECK_DEDUPE_MS = 30 * SECOND
/** VTpass's sandbox refuses repeats of the same number and product for up to about four minutes. */
export const VTPASS_DUPLICATE_WINDOW_MS = 4 * MINUTE

/** Live updates: one heartbeat on each open stream. */
export const SSE_HEARTBEAT_MS = 15 * SECOND
/** Fallback polling when the stream is down: jittered between these. */
export const POLL_MIN_MS = 2 * SECOND
export const POLL_MAX_MS = 4 * SECOND
/** "Not updating" shows after this much silence. */
export const STALE_AFTER_MS = MINUTE

/** Worker schedules. */
export const RATES_EVERY_MS = 60 * SECOND
export const SWEEP_EVERY_MS = 15 * SECOND
