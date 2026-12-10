import assert from "node:assert/strict"
import { test } from "node:test"
import { AUTO_LIMITS } from "@uchi/config"
import { balanceRetryAt, billerRetryAt, capWaitFrom, nameMoved } from "./auto-run.ts"

const HOUR = 3_600_000
const DAY = 24 * HOUR
// Fri 11 Dec 2026, 09:00 Lagos (08:00 UTC): a run's slot
const slot = Date.UTC(2026, 11, 11, 8)

test("biller unavailable: an hour later, then the next day, then the next date", () => {
  assert.equal(billerRetryAt(0, slot), slot + HOUR)
  assert.equal(billerRetryAt(1, slot + HOUR), slot + HOUR + DAY)
  assert.equal(billerRetryAt(AUTO_LIMITS.billerRetries, slot + DAY), null)
})

test("name changed: a different holder pauses; the same one in other case or spacing does not", () => {
  assert.equal(nameMoved("ADA OKAFOR", "BELLO MUSA"), true)
  assert.equal(nameMoved("ADA OKAFOR", "Ada  Okafor."), false)
  // a name not read this time, or never saved, is no reason to stop
  assert.equal(nameMoved("ADA OKAFOR", null), false)
  assert.equal(nameMoved(null, "ADA OKAFOR"), false)
})

test("cap reached: it waits for the period's end on Aevum, never before its own date", () => {
  const usd = 70_000n
  const max = 105_000n
  const periodEndMs = slot + 10 * DAY
  // fits: runs
  assert.equal(capWaitFrom(usd, max, { left: 700_000n, periodEndMs }, slot, slot), null)
  // the period is used up: wait until it ends
  assert.equal(capWaitFrom(usd, max, { left: 69_999n, periodEndMs }, slot, slot), periodEndMs)
  // over the per-spend limit: waits the same way
  assert.equal(capWaitFrom(200_000n, max, { left: 700_000n, periodEndMs }, slot, slot), periodEndMs)
  // a period that already ended still looks from this run's own date
  assert.equal(capWaitFrom(usd, max, { left: 0n, periodEndMs: slot - DAY }, slot, slot), slot)
  // Aevum unread: the price within the per-spend limit runs (the contract refuses an over-limit spend)
  assert.equal(capWaitFrom(usd, max, null, slot, slot), null)
})

test("balance low: again in a few minutes through the run's Lagos day, then the next date", () => {
  assert.equal(
    balanceRetryAt(slot, slot + 5 * 60_000),
    slot + 5 * 60_000 + AUTO_LIMITS.balanceRetryMs,
  )
  // 23:55 Lagos: ten minutes later is the next Lagos day
  const late = Date.UTC(2026, 11, 11, 22, 55)
  assert.equal(balanceRetryAt(slot, late), null)
})
