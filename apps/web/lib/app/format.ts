import { currencyOf } from "@uchi/config"
import { formatBillAmount, formatNaira, formatUsd } from "@uchi/core"
import { localeTag } from "@uchi/i18n"
import { getAddress, isAddress } from "viem"

/** Dollars from base units ("$0.34"); a dash when unknown. */
export const usd = (units: string | bigint | null | undefined) =>
  units === null || units === undefined ? "—" : formatUsd(BigInt(units))

/** Naira from kobo ("₦10,000"). */
export const naira = (kobo: string | bigint) => formatNaira(BigInt(kobo))

/**
 * A bill's amount in its biller's currency: naira ("₦10,000"), or airtime abroad's own ("GHS 5"), where `kobo` holds
 * hundredths of that currency.
 */
export const billAmount = (kobo: string | bigint, serviceId: string | null | undefined) =>
  formatBillAmount(BigInt(kobo), currencyOf(serviceId))

/** Where a rate came from, as people read it. */
export const rateSource = (source: string) =>
  ({
    paycrest: "Paycrest",
    "vtpass+paycrest": new Intl.ListFormat(localeTag(), { type: "conjunction" }).format([
      "VTpass",
      "Paycrest",
    ]),
    "exchangerate-api": "ExchangeRate-API",
  })[source] ?? source

/**
 * Times read the same on the server and in the browser ("9 Dec 2026", never "Dec 9"), in the viewer's own time zone;
 * a server-rendered time wraps in `When` so the browser may correct the hour.
 */

/** A time in the payer's own clock, 24-hour ("14:32"). */
export const clock = (at: string | number | Date) =>
  new Intl.DateTimeFormat(localeTag(), {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(at))

/** A list row's time: "14:32" today, "9 Dec · 23:54" on another day, so a list says where a day changed. */
export function when(at: string | number | Date): string {
  const d = new Date(at)
  const day = new Intl.DateTimeFormat(localeTag(), { day: "numeric", month: "short" })
  return day.format(d) === day.format(new Date()) ? clock(d) : `${day.format(d)} · ${clock(d)}`
}

/** A date and time ("9 Dec 2026, 14:32"). */
export const dateTime = (at: string | number | Date) =>
  new Intl.DateTimeFormat(localeTag(), {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(at))

/** "2:05" left until a time; "0:00" once it has passed. */
export function countdown(untilMs: number, now = Date.now()): string {
  const s = Math.max(0, Math.ceil((untilMs - now) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

/** Digits in groups of four, as tokens and meter numbers are read out. */
export const fours = (digits: string) => digits.replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ")

/** A Nigerian phone number as people read it: "0801 111 1111". */
export const phoneGroups = (digits: string) =>
  /^\d{11}$/.test(digits)
    ? `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`
    : digits

/** "0x1234…abcd". */
/** "0xEbB1…8A1C": checksummed, so one address reads the same in every row whatever case it was stored in. */
export const shortAddress = (a: string) => {
  const c = isAddress(a, { strict: false }) ? getAddress(a) : a
  return `${c.slice(0, 6)}…${c.slice(-4)}`
}

/** A duration as people read it: "840 ms", "2.1 s", "48 s", "3 min", "2 h". */
export function duration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "–"
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)} s`
  if (ms < 90_000) return `${Math.round(ms / 1000)} s`
  if (ms < 90 * 60_000) return `${Math.round(ms / 60_000)} min`
  return `${Math.round(ms / 3_600_000)} h`
}
