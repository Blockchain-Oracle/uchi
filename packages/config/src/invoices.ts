/**
 * Invoices (S06b, acceptance/S06b.md D-S06b-1 … D-S06b-12): limits, the reminder plan, the payer's hold, client
 * email limits, and the card's subscription rule (A26). Money in tUSD8 base units (6 decimals).
 */
import { DAY, HOUR, MINUTE } from "./timing.ts"

const CENT = 10_000n
const DOLLAR = 1_000_000n

/** An invoice on the test network: $0.01 to $10,000; 1 to 20 lines; quantities 1–999. */
export const INVOICE_LIMITS = {
  minTotal: CENT,
  maxTotal: 10_000n * DOLLAR,
  maxLines: 20,
  maxQuantity: 999,
  descriptionMax: 120,
  noteMax: 280,
  nameMax: 80,
  addressMax: 160,
} as const

/** The due-date chips, in days from sending ("receipt" is the day it is sent). */
export const INVOICE_DUE_CHIPS = ["receipt", "7", "14", "30", "date"] as const
export type InvoiceDueKind = (typeof INVOICE_DUE_CHIPS)[number]
/** A picked due date can be at most this far ahead. */
export const INVOICE_DUE_MAX_DAYS = 365
/**
 * The test network's overdue control (acceptance/S06b.md C11): a picked due date may be this many days in the past,
 * so an invoice can be signed already Overdue and walked without waiting. 0 turns it off (a main network).
 */
export const INVOICE_TEST_PAST_DAYS = 30

/**
 * Reminders: days relative to the due date (negative is before); for "On receipt", days after sending. At most four,
 * never two within 24 hours, at 09:00 Lagos.
 */
export const INVOICE_REMINDER_DAYS = { dated: [-3, 0, 3, 7], receipt: [3, 7] } as const
export const INVOICE_REMINDER_HOUR_LAGOS = 9
export const INVOICE_REMINDERS_MAX = 4
export const INVOICE_REMINDER_GAP_MS = 24 * HOUR

/** A payer's hold on an invoice (a wallet's authorization is valid this long; others see "Someone is paying"). */
export const INVOICE_LEASE_MS = 10 * MINUTE

/** Emails to clients a sender may cause in a day (sent invoices, reminders), across all invoices. */
export const INVOICE_CLIENT_EMAILS_PER_DAY = 20

/** The public address: `/i/<6 characters>` from an alphabet with no look-alikes. */
export const INVOICE_ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
export const INVOICE_ID_LENGTH = 6

/**
 * A subscription (A26): the same shop charged one card at least twice, with consecutive charges this far apart. The
 * test network's window starts at a minute, so two real simulator purchases a few minutes apart show it.
 */
export const SUBSCRIPTION_GAP_MS = { min: 25 * DAY, max: 35 * DAY } as const
export const TEST_SUBSCRIPTION_GAP_MS = { min: MINUTE, max: 35 * DAY } as const
