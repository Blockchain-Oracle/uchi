import assert from "node:assert/strict"
import { test } from "node:test"
import {
  CENT,
  ceilToCent,
  crossRate,
  formatBillAmount,
  formatNaira,
  formatRateIn,
  formatUsd,
  koboFromProvider,
  nairaAbout,
  parseNaira,
  parseRate,
  rateToString,
  USD,
  usdForKobo,
} from "./money.ts"

test("naira to dollars rounds up to the cent, exactly", () => {
  const rate = parseRate("1472.34")
  // ₦500 / 1472.34 = 0.33959… → $0.34
  assert.equal(usdForKobo(50_000n, rate), 34n * CENT)
  // ₦1 = $0.000679… → one cent, never zero
  assert.equal(usdForKobo(100n, rate), CENT)
  // ₦400,000 / 1472.34 = 271.677… → $271.68
  assert.equal(usdForKobo(40_000_000n, rate), 27_168n * CENT)
  // exactly on a cent boundary stays put: ₦1,472.34 at 1472.34 is $1.00
  assert.equal(usdForKobo(147_234n, rate), USD)
  // many decimals
  assert.equal(usdForKobo(100_000n, parseRate("1500.123456789")), 67n * CENT)
})

test("dollars to naira for a balance rounds down to the naira", () => {
  const rate = parseRate("1472.34")
  // $0.07 × 1472.34 = ₦103.06… → ₦103
  assert.equal(nairaAbout(7n * CENT, rate), 10_300n)
  // $1.00 → ₦1,472
  assert.equal(nairaAbout(USD, rate), 147_200n)
  assert.equal(nairaAbout(0n, rate), 0n)
})

test("rates read and print without loss", () => {
  assert.equal(rateToString(parseRate("1472.34")), "1472.34")
  assert.equal(rateToString(parseRate("0.05")), "0.05")
  assert.throws(() => parseRate("0"))
  assert.throws(() => parseRate("-1"))
  assert.throws(() => parseRate("1e3"))
})

test("people's amounts parse and print", () => {
  assert.equal(parseNaira("₦1,000"), 100_000n)
  assert.equal(parseNaira("500.5"), 50_050n)
  assert.equal(parseNaira("abc"), null)
  assert.equal(formatNaira(1_000_000n), "₦10,000")
  assert.equal(formatNaira(50_050n), "₦500.50")
  assert.equal(formatUsd(1_234_560_000n), "$1,234.56")
  assert.equal(formatUsd(-340_000n), "−$0.34")
  assert.equal(formatUsd(340_000n, { sign: true }), "+$0.34")
  assert.equal(ceilToCent(340_001n), 350_000n)
})

test("provider naira amounts are exact or refused", () => {
  assert.equal(koboFromProvider("500"), 50_000n)
  assert.equal(koboFromProvider("1860.4700"), 186_047n)
  assert.equal(koboFromProvider(1860.47), 186_047n)
  assert.equal(koboFromProvider("2,700.00"), 270_000n)
  assert.throws(() => koboFromProvider("1860.471"))
})

test("airtime abroad: amounts in their own currency, dollars through VTpass's naira rate", () => {
  assert.equal(formatBillAmount(500n, "GHS"), "GHS 5")
  assert.equal(formatBillAmount(1_000_050n, "KES"), "KES 10,000.50")
  assert.equal(formatBillAmount(50_000n), "₦500")
  // ₦1,456.20 per dollar and ₦132.23 per cedi: 11.012629... cedis per dollar, kept down to 6 decimals
  const r = crossRate(parseRate("1456.20"), parseRate("132.23"))
  assert.equal(rateToString(r), "11.012629")
  assert.equal(formatRateIn(r, "GHS"), "GHS 11.01")
  // GHS 5 costs 5 / 11.012629 = $0.454..., rounded up to $0.46
  assert.equal(usdForKobo(500n, r), 46n * CENT)
})
