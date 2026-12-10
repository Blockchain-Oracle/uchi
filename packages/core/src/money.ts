/**
 * Money as bigints, never floats. Dollars are tUSD8 base units (6 decimals); people type and read 2.
 * Naira is held in kobo (1/100 naira). A rate is "naira per dollar" as a decimal string from the rate source.
 */
import { DISPLAY_DECIMALS, TOKEN_DECIMALS } from "@uchi/config"
import { lang } from "@uchi/i18n"

/** Base units in one dollar. */
export const USD = 10n ** BigInt(TOKEN_DECIMALS)
/** Base units in one cent: the smallest amount people see, and the step every quote rounds up to. */
export const CENT = USD / 10n ** BigInt(DISPLAY_DECIMALS)
/** Kobo in one naira. */
export const KOBO_PER_NAIRA = 100n

/** A rate kept exactly: `scaled / 10^decimals` naira per dollar. */
export type Rate = { scaled: bigint; decimals: number }

const DECIMAL = /^(\d+)(?:\.(\d+))?$/

/** Reads a positive decimal string ("1472.34") into an exact rate. Throws on anything else. */
export function parseRate(text: string): Rate {
  const m = DECIMAL.exec(text.trim())
  if (!m) throw new Error(`not a rate: ${text}`)
  const whole = m[1] ?? "0"
  const frac = m[2] ?? ""
  const scaled = BigInt(whole + frac)
  if (scaled <= 0n) throw new Error(`rate must be positive: ${text}`)
  return { scaled, decimals: frac.length }
}

export function rateToString(rate: Rate): string {
  const s = rate.scaled.toString().padStart(rate.decimals + 1, "0")
  if (rate.decimals === 0) return s
  return `${s.slice(0, -rate.decimals)}.${s.slice(-rate.decimals)}`
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b

/**
 * What a naira amount costs in dollars at a rate, rounded **up to a whole cent**, so the dollars people read are
 * exactly what moves on chain. cents = ceil(kobo / rate), because (kobo / 100) / rate × 100 = kobo / rate.
 */
export function usdForKobo(kobo: bigint, rate: Rate): bigint {
  if (kobo <= 0n) throw new Error("amount must be positive")
  const cents = ceilDiv(kobo * 10n ** BigInt(rate.decimals), rate.scaled)
  return cents * CENT
}

/**
 * About what dollars are worth in naira at a rate, rounded **down** to a whole naira: for an "≈ ₦" line beside a
 * balance, never for a price (prices go naira → dollars through `usdForKobo`).
 */
export function nairaAbout(units: bigint, rate: Rate): bigint {
  const kobo = (units * rate.scaled * KOBO_PER_NAIRA) / (10n ** BigInt(rate.decimals) * USD)
  return (kobo / KOBO_PER_NAIRA) * KOBO_PER_NAIRA
}

/** Rounds base units up to the next whole cent. */
export function ceilToCent(units: bigint): bigint {
  return ceilDiv(units, CENT) * CENT
}

/**
 * A typed amount as hundredths: "1,234.56", "1 234,56", "1.234,56" and "0,4" all read as people mean them, in every
 * language. A comma with one or two digits after it, at the end, is the decimal point (French writes 0,40; English
 * never groups that way); otherwise commas and dots before the last two digits group thousands.
 */
function hundredths(text: string, symbol: RegExp): bigint | null {
  let s = text.replace(symbol, "").replace(/[\s\u00a0\u202f]/g, "")
  if (/,\d{1,2}$/.test(s)) {
    const at = s.lastIndexOf(",")
    s = `${s.slice(0, at).replace(/[.,]/g, "")}.${s.slice(at + 1)}`
  } else s = s.replace(/,/g, "")
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s)
  if (!m) return null
  return BigInt(m[1] ?? "0") * 100n + BigInt((m[2] ?? "").padEnd(2, "0") || "0")
}

/** Naira typed by a person ("1,000", "500.50", "500,50") → kobo; null when it isn't a money amount. */
export function parseNaira(text: string): bigint | null {
  return hundredths(text, /₦/g)
}

/** Dollars typed by a person ("2", "0.40", "0,40") → base units; null when it isn't a money amount. */
export function parseUsd(text: string): bigint | null {
  const cents = hundredths(text, /\$/g)
  return cents === null ? null : cents * CENT
}

/**
 * How the current language writes money: English and Swahili "$1,234.56" and "₦10,000"; French "1 234,56 $" and
 * "10 000 ₦" (a narrow no-break space between thousands, a no-break space before the symbol).
 */
const style = () =>
  lang() === "fr"
    ? { group: "\u202f", decimal: ",", after: true }
    : { group: ",", decimal: ".", after: false }

const group = (digits: string, sep = style().group) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, sep)

/** A positive amount in hundredths with its symbol where the language puts it, cents shown or dropped. */
function money(minor: bigint, symbol: string, cents: "always" | "if-any", space = false): string {
  const st = style()
  const whole = group((minor / 100n).toString(), st.group)
  const k = minor % 100n
  const num =
    cents === "if-any" && k === 0n ? whole : `${whole}${st.decimal}${k.toString().padStart(2, "0")}`
  return st.after ? `${num}\u00a0${symbol}` : `${symbol}${space ? " " : ""}${num}`
}

/** "$1,234.56" (French "1 234,56 $") from base units; amounts below a cent show as "$0.00" (never in a quote). */
export function formatUsd(units: bigint, opts: { sign?: boolean } = {}): string {
  const neg = units < 0n
  const abs = neg ? -units : units
  const prefix = neg ? "−" : opts.sign ? "+" : ""
  return `${prefix}${money(abs / CENT, "$", "always")}`
}

/** The number alone, for an amount field ("1,234.56", French "1 234,56"): what parseUsd reads back. */
export function formatUsdNumber(units: bigint): string {
  const st = style()
  const cents = (units < 0n ? -units : units) / CENT
  return `${group((cents / 100n).toString(), st.group)}${st.decimal}${(cents % 100n).toString().padStart(2, "0")}`
}

/** "₦10,000" for whole naira, "₦500.50" otherwise (French "10 000 ₦", "500,50 ₦"). */
export function formatNaira(kobo: bigint): string {
  const neg = kobo < 0n
  return `${neg ? "−" : ""}${money(neg ? -kobo : kobo, "₦", "if-any")}`
}

/**
 * A bill's amount in its own currency, in hundredths of a unit: "₦10,000" for naira, "GHS 5" or "KES 100.50" for
 * airtime abroad (the currency's code, so no two read alike).
 */
export function formatBillAmount(minor: bigint, currency = "NGN"): string {
  if (currency === "NGN") return formatNaira(minor)
  const neg = minor < 0n
  return `${neg ? "−" : ""}${money(neg ? -minor : minor, currency, "if-any", true)}`
}

/** A rate in its currency per dollar, to the hundredth: "₦1,480.67", "GHS 11.03". */
export function formatRateIn(rate: Rate, currency = "NGN"): string {
  return formatBillAmount((rate.scaled * 100n) / 10n ** BigInt(rate.decimals), currency)
}

/**
 * Dollars → local units, through naira: a rate of `ngnPerUsd` naira per dollar and `ngnPerUnit` naira per unit of
 * the local currency (VTpass's `variation_rate`) gives units per dollar, kept to 6 decimals and rounded **down** (so
 * the dollars asked for round up, never down).
 */
export function crossRate(ngnPerUsd: Rate, ngnPerUnit: Rate): Rate {
  const decimals = 6
  const scaled =
    (ngnPerUsd.scaled * 10n ** BigInt(ngnPerUnit.decimals) * 10n ** BigInt(decimals)) /
    (ngnPerUnit.scaled * 10n ** BigInt(ngnPerUsd.decimals))
  if (scaled <= 0n) throw new Error("rate out of range")
  return { scaled, decimals }
}

/** "₦1,472 per $" with the rate rounded to whole naira for reading; the exact rate is kept on the quote. */
export function formatRate(rate: Rate): string {
  // to the kobo, as the source gives it: ₦1,480.67
  const kobo = (rate.scaled * 100n) / 10n ** BigInt(rate.decimals)
  return formatNaira(kobo)
}

/** Naira from a provider's decimal amount ("500", "1860.47", 500) → kobo. */
export function koboFromProvider(value: string | number): bigint {
  const raw = typeof value === "number" ? value.toFixed(2) : value.trim()
  // "500.0000" and "500.50" are fine; digits past the kobo must be zeros, or the amount isn't exact.
  const s = raw.replace(/^(\d[\d,]*\.\d{2})0+$/, "$1").replace(/^(\d[\d,]*)\.0+$/, "$1")
  const k = parseNaira(s)
  if (k === null) throw new Error(`not a naira amount: ${String(value)}`)
  return k
}
