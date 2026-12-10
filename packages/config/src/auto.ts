/** Auto top-up (acceptance/S06.md D-S06-1…7): how the scheduler paces itself. */
import { HOUR, MINUTE } from "./timing.ts"

export const AUTO_LIMITS = {
  /** The heads-up goes from this long before a run. */
  headsUpMs: 24 * HOUR,
  /** Not enough dollars: tried again this often, until the run's Lagos day ends. */
  balanceRetryMs: 10 * MINUTE,
  /** The biller wasn't answering: tried again after an hour, then the next day; twice in all. */
  billerRetryMs: HOUR,
  billerRetries: 2,
  /** A refunded run is tried once more, an hour later. */
  refundRetryMs: HOUR,
  /** "Run the next one now" (test network), at most this often per auto top-up. */
  runNowSpacingMs: 2 * MINUTE,
  /** The quote a run makes for itself stays good this long (the worker signs within seconds). */
  quoteTtlMs: 10 * MINUTE,
  /** The most one run may spend on chain, as a share of its dollars today (the rate moves). */
  maxPerSpendPercent: 150n,
  /** "Never" ends after a year; a chosen end may be at most this far. */
  defaultDays: 365,
  maxDays: 366,
  /** Auto top-ups live at once per account. */
  perAccount: 10,
} as const

/** Notices nobody's action starts (acceptance/S06.md D-S06-16): how early each one goes. */
export const REMINDERS = {
  /** TV due, an allowance or an auto top-up ending: this long before. */
  soonMs: 3 * 24 * 60 * 60 * 1000,
  /** A pay link nobody has paid: this long before it expires (and once when it has). */
  linkWarnMs: 24 * 60 * 60 * 1000,
  /** Decoders whose due date is read again from the biller, at most, each hour. */
  tvChecksPerHour: 5,
  /** Monday's digests go from this Lagos hour. */
  digestHourLagos: 9,
} as const
