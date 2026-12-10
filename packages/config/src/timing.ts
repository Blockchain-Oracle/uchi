/** Every interval Uchi waits on, in milliseconds. */
export const SECOND = 1_000
export const MINUTE = 60 * SECOND
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

/** A quote holds its price this long. */
export const QUOTE_TTL_MS = 60 * SECOND
/** A pay link's quote holds while the family member pays. */
export const LINK_QUOTE_TTL_MS = 10 * MINUTE
/** A pay link stays open this long. */
export const LINK_TTL_MS = 72 * HOUR
/** A link a sticker tap makes lives an hour: long enough to pay, short enough not to pile up. */
export const STICKER_LINK_TTL_MS = HOUR
/** A wallet's signed funding is sent only while this much of its `validBefore` is left (S04 pre-mortem #6). */
export const WALLET_SEND_MARGIN_MS = 60 * SECOND
/** The device cookie lasts this long (Chrome caps cookies at 400 days). */
export const DEVICE_TTL_MS = 400 * 24 * HOUR
/** The biller has this long after funding to deliver; then anyone can refund. */
export const DELIVERY_WINDOW_MS = 30 * MINUTE
/** The window for the test numbers that never deliver, so the refund at the deadline can be watched. */
export const TEST_DELIVERY_WINDOW_MS = 3 * MINUTE

/** Name checks for the same number are answered from one call for this long. */
export const NAME_CHECK_DEDUPE_MS = 30 * SECOND
/**
 * VTpass refuses a repeat of the same product and number as a likely duplicate (`019`); the window measured 15–40 s
 * on 9 Dec, so requests for one product and number are spaced this far apart across every payer.
 */
export const SAME_NUMBER_SPACING_MS = 45 * SECOND

/** Asking the biller again: 15 s, 30 s, 1 min, 2 min, then every 2 min, each jittered by this fraction. */
export const REQUERY_LADDER_MS = [15 * SECOND, 30 * SECOND, MINUTE, 2 * MINUTE] as const
export const REQUERY_EVERY_MS = 2 * MINUTE
export const REQUERY_JITTER = 0.2
/** No new request to the biller this close to the deadline. */
export const VEND_CUTOFF_MS = 2 * MINUTE
/** The last question to the biller is asked this long before the deadline. */
export const LAST_QUERY_BEFORE_DEADLINE_MS = MINUTE
/** A payment shows "Taking longer" this long after it was sent. */
export const TAKING_LONGER_AFTER_MS = 2 * MINUTE
/** After the money came back, the biller is asked again this often for a day, to catch a late delivery. */
export const LATE_CHECK_EVERY_MS = 10 * MINUTE
export const LATE_CHECK_FOR_MS = 24 * HOUR
/** VTpass's float ran out (`018`): try a fresh request this much later, if the deadline allows. */
export const FLOAT_RETRY_MS = 2 * MINUTE
/** A rate older than this can't price a bill. */
export const RATE_STALE_AFTER_MS = 10 * MINUTE
/** Airtime abroad's rates are published once a day: older than this, they can't price a bill. */
export const ABROAD_RATE_STALE_AFTER_MS = 26 * HOUR
/** "Try a test meter" holds its meter for one visitor this long. */
export const TEST_FIXTURE_HOLD_MS = 5 * MINUTE
/** Take it back appears this long after the deadline if the money is still held (the sweep normally got there). */
export const TAKE_IT_BACK_AFTER_MS = MINUTE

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
export const ALARMS_EVERY_MS = MINUTE
export const REFILL_EVERY_MS = MINUTE
export const CATALOGUE_EVERY_MS = HOUR

/** Our own transactions: a send still unmined after this is replaced at the same nonce with a higher fee. */
export const CHAIN_SEND_STUCK_AFTER_MS = MINUTE
/** Each replacement pays this much more (percent), at most this many times; then the lane stops and alarms. */
export const CHAIN_SEND_BUMP_PERCENT = 15n
export const CHAIN_SEND_MAX_BUMPS = 3
/** A send is done at this many confirmations. */
export const CHAIN_SEND_CONFIRMATIONS = 2

/** A passkey prompt waits this long. */
export const PASSKEY_TIMEOUT_MS = MINUTE
/** A signed-in session lasts this long since its last use. */
export const SESSION_TTL_MS = 30 * 24 * HOUR
/** A prepared payment's sponsorship is valid this long (the paymaster's validUntil). */
export const SPONSORSHIP_TTL_MS = 10 * MINUTE
/** The bundler's answer is awaited this long before the same bytes are sent again. */
export const BUNDLER_TIMEOUT_MS = 20 * SECOND
