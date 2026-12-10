/**
 * The ops console and `/status` (acceptance/S07.md D-S07-1…7): who may operate, what each role may do, and the
 * thresholds that turn real traffic into a biller's state.
 */
import { HOUR, MINUTE, SECOND } from "./timing.ts"

/** What an operator may do: read the console, flip the switches, move money back, act on cards. */
export const OPS_ROLES = ["watch", "switch", "money", "cards"] as const
export type OpsRole = (typeof OPS_ROLES)[number]

/**
 * Operators by their Uchi account's address (lowercase). Anyone else gets the app's 404 at `/ops`. Every role
 * includes `watch`.
 */
export const OPERATORS: Readonly<Record<string, readonly OpsRole[]>> = {
  // the S06b/S07 walk account (a test-browser passkey), so the console can be walked end to end
  "0x73c61da187c66ec7f1db5aeb2f94bc774260dac9": ["watch", "switch", "money", "cards"],
}

/** Which role each console action needs. */
export const OPS_ACTION_ROLE = {
  switch: "switch",
  biller: "switch",
  requery: "money",
  refund: "money",
  refundDelivered: "money",
  reread: "cards",
  freeze: "cards",
} as const satisfies Record<string, OpsRole>
export type OpsActionName = keyof typeof OPS_ACTION_ROLE

/** A prepared action waits this long for its Face ID. */
export const OPS_STEP_UP_TTL_MS = 2 * MINUTE

/** A biller's state is read from this much of its recent traffic. */
export const BILLER_HEALTH_WINDOW_MS = 30 * MINUTE
/** A median answer slower than this reads "slow". */
export const BILLER_SLOW_MS = 15 * SECOND
/** An answer that never came within this long counts as a timeout. */
export const BILLER_TIMEOUT_MS = 60 * SECOND
/** The last this-many answers all failing reads "not answering". */
export const BILLER_DOWN_AFTER = 3
/** How long a read of "is VTpass's own system failing" is reused (the worker asks VTpass every minute). */
export const PROVIDER_DOWN_READ_MS = 10_000

/** How long a read of what has arrived at an invoice's own address is reused on its page. */
export const INVOICE_INBOX_READ_MS = 5_000
/** How many days after an invoice is paid or cancelled the worker still watches its address, to send a late transfer
 * on to the issuer. */
export const INVOICE_INBOX_SWEEP_DAYS = 7

/** A payment still on its way after this long is on the ops queue. */
export const OPS_QUEUE_LATE_MS = 10 * MINUTE
/** The card's approval time on the landing and `/status`: the last this-many approved purchases. */
export const CARD_TIMING_SAMPLE = 50
/** `/status` and the ops numbers: the card's window. */
export const CARD_STATUS_WINDOW_MS = HOUR
/** `/status` is read again at most this often (seconds; Next's `revalidate`). */
export const STATUS_REVALIDATE_S = 30
/** Aevum's pace on `/status`: the mean gap over the last this-many blocks. */
export const CHAIN_PACE_BLOCKS = 50
/**
 * Aevum counts as stopped once its newest block, by the fresher of our RPC and the explorer's own node, is this old
 * (10 Dec: it made no block from 23:04 WAT, and a Send prepared in that time waited 11 minutes and blocked the
 * account): payments are refused up front and the app's band says since when.
 */
export const AEVUM_STOPPED_MS = 120_000
/** One reading of Aevum's newest block is reused this long, by every request on one server. */
export const AEVUM_HEAD_READ_MS = 5_000
/** The app's band asks this often whether paying is paused or Aevum has stopped. */
export const APP_BAND_READ_MS = 20_000
