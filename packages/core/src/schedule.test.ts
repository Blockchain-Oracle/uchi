import assert from "node:assert/strict"
import { test } from "node:test"
import { lagosDate, nextRuns, parseDueDate, runTimeOn } from "./schedule.ts"

const iso = (ms: number) => new Date(ms).toISOString()

test("monthly on a date: 09:00 Lagos, skipping a date already past today", () => {
  // 10 Dec 2026 12:00 Lagos
  const now = Date.UTC(2026, 11, 10, 11)
  assert.deepEqual(nextRuns({ every: "month", day: 2 }, now).map(iso), [
    "2027-01-02T08:00:00.000Z",
    "2027-02-02T08:00:00.000Z",
    "2027-03-02T08:00:00.000Z",
  ])
  // the 10th at 09:00 has passed at 12:00; the 11th hasn't
  assert.equal(
    iso(nextRuns({ every: "month", day: 10 }, now, 1)[0] as number),
    "2027-01-10T08:00:00.000Z",
  )
  assert.equal(
    iso(nextRuns({ every: "month", day: 11 }, now, 1)[0] as number),
    "2026-12-11T08:00:00.000Z",
  )
})

test("weekly: the next three of a weekday, the Lagos day deciding", () => {
  // Thu 10 Dec 2026 at 23:30 Lagos is still Thursday there (22:30 UTC)
  const now = Date.UTC(2026, 11, 10, 22, 30)
  assert.equal(lagosDate(now), "2026-12-10")
  assert.deepEqual(nextRuns({ every: "week", weekday: 5 }, now).map(iso), [
    "2026-12-11T08:00:00.000Z",
    "2026-12-18T08:00:00.000Z",
    "2026-12-25T08:00:00.000Z",
  ])
})

test("every two weeks from its first date, never repeating a run", () => {
  const anchor = "2026-12-14"
  const first = runTimeOn(anchor)
  assert.deepEqual(nextRuns({ every: "2weeks", anchor }, first - 1, 2).map(iso), [
    "2026-12-14T08:00:00.000Z",
    "2026-12-28T08:00:00.000Z",
  ])
  assert.equal(
    iso(nextRuns({ every: "2weeks", anchor }, first, 1)[0] as number),
    "2026-12-28T08:00:00.000Z",
  )
})

test("TV: two days before the due date, once; nothing without a due date", () => {
  const now = Date.UTC(2026, 11, 10, 11)
  assert.deepEqual(nextRuns({ every: "tv-due", daysBefore: 2 }, now, 3, "2026-12-20").map(iso), [
    "2026-12-18T08:00:00.000Z",
  ])
  assert.deepEqual(nextRuns({ every: "tv-due", daysBefore: 2 }, now, 3, null), [])
  // due tomorrow: run now rather than after it's due
  const soon = nextRuns({ every: "tv-due", daysBefore: 2 }, now, 3, "2026-12-11")
  assert.equal(soon.length, 1)
  assert.ok((soon[0] as number) < runTimeOn("2026-12-11"))
})

test("due dates in every format a biller writes", () => {
  assert.equal(parseDueDate("2026-12-14"), "2026-12-14")
  assert.equal(parseDueDate("2026-12-14T00:00:00"), "2026-12-14")
  assert.equal(parseDueDate("14/12/2026"), "2026-12-14")
  assert.equal(parseDueDate("4-1-2027"), "2027-01-04")
  assert.equal(parseDueDate("14 Dec 2026"), "2026-12-14")
  assert.equal(parseDueDate("31/02/2027"), null)
  assert.equal(parseDueDate("soon"), null)
  assert.equal(parseDueDate(undefined), null)
})
