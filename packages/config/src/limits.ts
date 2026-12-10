/**
 * Amounts the app and the worker go by. Dollars in tUSD8 base units (6 decimals), naira in kobo, gas in wei.
 * The contracts' own limits are in `contracts.ts`.
 */

const USD = 1_000_000n
const CENTS = USD / 100n
const NAIRA = 100n

/**
 * Test dollars each new account gets from the treasury, once. $0.35 until QDay's test dollars arrive (then $2.00):
 * the whole pool was $0.45 on 9 Dec (acceptance/S02.md D-S02-5). A test meter (₦500, about $0.34) fits inside it,
 * and with settlement keeping nothing the paid bill comes back to the pool, so each new account costs it about a cent.
 */
export const STARTER_USD = 35n * CENTS

/** "Try a test meter" pays this much, or the DisCo's minimum when that is higher, and only if it fits one grant. */
export const TEST_METER_KOBO = 500n * NAIRA
/** The first amount offered for airtime. */
export const AIRTIME_DEFAULT_KOBO = 100n * NAIRA
/**
 * Amount presets on Pay (naira), per kind. Sized so the first ones fit a starter grant on the test network (₦500 is
 * about $0.34), while the rest are everyday amounts.
 */
export const NAIRA_PRESETS_KOBO = {
  electricity: [500n * NAIRA, 1_000n * NAIRA, 2_000n * NAIRA, 5_000n * NAIRA],
  airtime: [100n * NAIRA, 200n * NAIRA, 500n * NAIRA, 1_000n * NAIRA],
} as const
/** WAEC: PINs per payment. */
export const WAEC_MAX_PINS = 10

/** Sponsored operations: the most one account may send in a UTC day, and the most for everyone. */
export const SPONSORED_OPS_PER_ACCOUNT_PER_DAY = 30
export const SPONSORED_OPS_PER_DAY = 2_000

/**
 * On the test network, settlement keeps this much and gives the rest back to the treasury (the money loop). $0 while
 * the whole pool is under a dollar, so every delivered bill refills the starter pool; $1 once QDay's test dollars
 * arrive (the reserve only pays the operator's refunds after delivery, S07).
 */
export const SETTLEMENT_KEEP_USD = 0n * USD

/** Alarm floors: below these the operator is told (acceptance/S02.md D-S02-21). */
export const ALARM_FLOORS = {
  /** The refund reserve's own balance (it pays refunds after delivery). */
  reserveUsd: 1n * USD,
  /** What the reserve still lets BillEscrow pull. */
  reserveApprovalUsd: 100n * USD,
  /** The paymaster's deposit at the EntryPoint. */
  paymasterDepositWei: 10_000_000_000_000_000n,
  /** Gas on each worker and web key that sends transactions. */
  keyGasWei: 20_000_000_000_000_000n,
  /** Our float at VTpass. */
  vtpassFloatKobo: 50_000n * NAIRA,
  /** Our wallet at Paybeta, which sells electricity and airtime from 10 Dec. */
  paybetaFloatKobo: 50_000n * NAIRA,
} as const

/** The bills a sticker can sit on: a meter, a decoder, a phone. */
export const STICKER_KINDS = ["electricity", "airtime", "data", "tv"] as const

/** Tap stickers (acceptance/S04.md D-S04-9). */
export const STICKER_LIMITS = {
  labelMax: 40,
  madeByMax: 40,
  /** Stickers one saved bill may have (each is revoked alone). */
  perBill: 10,
  /** Payments started from one sticker by one address in a minute. */
  tapsPerMinute: 6,
} as const

/** Pay links (acceptance/S04.md D-S04-2): what the asker types. */
export const LINK_LIMITS = {
  askedByMax: 40,
  noteMax: 80,
  /** Links one device or account may make in a day. */
  perDay: 50,
} as const

/** Emails (acceptance/S04.md D-S04-11): confirmation links to one address an hour, sends tried, the card's warning. */
export const EMAIL_LIMITS = {
  confirmsPerAddressPerHour: 3,
  addressMax: 254,
  attempts: 6,
  /** "Ends soon": this many days before a card's last day. */
  cardEndingDays: 3,
} as const

/** A card shared with someone at home (D-S04-12): names as typed, and the holder's tries a minute. */
export const CARD_SHARE_LIMITS = { nameMax: 30, triesPerMinute: 6 } as const
