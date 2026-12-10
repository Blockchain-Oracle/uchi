/**
 * When an auto top-up runs (acceptance/S06.md D-S06-2). Lagos keeps UTC+1 all year (no daylight saving), so a Lagos
 * date is the UTC date of `ms + 1 h`, and 09:00 Lagos is 08:00 UTC. Every function here is pure: the worker and the
 * setup dialog call the same ones, so "the next three dates" the person reads are the dates that run.
 */

/** Runs start at 09:00 Lagos. */
export const RUN_HOUR_UTC = 8
const DAY_MS = 86_400_000
const LAGOS_MS = 3_600_000

export type Schedule =
  | { every: "week"; weekday: number }
  | { every: "2weeks"; anchor: string }
  | { every: "month"; day: number }
  | { every: "tv-due"; daysBefore: number }

/** The Lagos calendar date of a moment, as YYYY-MM-DD. */
export const lagosDate = (ms: number) => new Date(ms + LAGOS_MS).toISOString().slice(0, 10)

/** 09:00 Lagos on a Lagos date (YYYY-MM-DD). */
export function runTimeOn(date: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number]
  return Date.UTC(y, m - 1, d, RUN_HOUR_UTC)
}

/** Is the schedule well formed (the dialog and the API check the same thing)? */
export function validSchedule(s: Schedule): boolean {
  switch (s.every) {
    case "week":
      return Number.isInteger(s.weekday) && s.weekday >= 0 && s.weekday <= 6
    case "2weeks":
      return /^\d{4}-\d{2}-\d{2}$/.test(s.anchor) && !Number.isNaN(runTimeOn(s.anchor))
    case "month":
      return Number.isInteger(s.day) && s.day >= 1 && s.day <= 28
    case "tv-due":
      return Number.isInteger(s.daysBefore) && s.daysBefore >= 1 && s.daysBefore <= 7
  }
}

/**
 * The next `count` run times strictly after `after`. A TV schedule needs the biller's due date (YYYY-MM-DD): it runs
 * `daysBefore` days before it, once; after a renewal the next due date is read again, so it returns at most one time
 * (none when the due date is unknown or that day has passed).
 */
export function nextRuns(
  s: Schedule,
  after: number,
  count = 3,
  dueDate: string | null = null,
): number[] {
  const out: number[] = []
  if (s.every === "tv-due") {
    if (!dueDate) return out
    const t = runTimeOn(dueDate) - s.daysBefore * DAY_MS
    // a due date that is close already: run as soon as possible, never after it's due
    if (t > after) out.push(t)
    else if (runTimeOn(dueDate) > after) out.push(after + 60_000)
    return out
  }
  if (s.every === "2weeks") {
    const anchor = runTimeOn(s.anchor)
    const k = anchor > after ? 0 : Math.floor((after - anchor) / (14 * DAY_MS)) + 1
    for (let i = 0; out.length < count; i++) out.push(anchor + (k + i) * 14 * DAY_MS)
    return out
  }
  if (s.every === "week") {
    let day = runTimeOn(lagosDate(after))
    for (let i = 0; out.length < count && i < 7 * (count + 1); i++, day += DAY_MS) {
      if (new Date(day).getUTCDay() === s.weekday && day > after) out.push(day)
    }
    return out
  }
  // every month on a day (1–28, so every month has it)
  const today = new Date(after + LAGOS_MS)
  let y = today.getUTCFullYear()
  let m = today.getUTCMonth()
  while (out.length < count) {
    const t = Date.UTC(y, m, s.day, RUN_HOUR_UTC)
    if (t > after) out.push(t)
    m += 1
    if (m === 12) {
      m = 0
      y += 1
    }
  }
  return out
}

/** About how many runs fall in 30 days, to prefill the monthly ceiling (2 × the month's expected spend). */
export function runsPer30Days(s: Schedule): number {
  switch (s.every) {
    case "week":
      return 5
    case "2weeks":
      return 3
    default:
      return 1
  }
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]

/**
 * A decoder's due date as a biller writes it, as `YYYY-MM-DD`: `2026-12-14`, `2026-12-14T00:00:00`, `14/12/2026`,
 * `14-12-2026` or `14 Dec 2026` (acceptance/S06.md, Codex #13). Anything else (or an impossible date) is null.
 */
export function parseDueDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const s = raw.trim()
  let ymd: [number, number, number] | null = null
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  const numeric = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s)
  const words = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})$/.exec(s)
  if (iso) ymd = [Number(iso[1]), Number(iso[2]), Number(iso[3])]
  else if (numeric) ymd = [Number(numeric[3]), Number(numeric[2]), Number(numeric[1])]
  else if (words) {
    const mi = MONTHS.indexOf((words[2] ?? "").toLowerCase())
    if (mi < 0) return null
    ymd = [Number(words[3]), mi + 1, Number(words[1])]
  }
  if (!ymd) return null
  const [y, m, d] = ymd
  const date = new Date(Date.UTC(y, m - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d)
    return null
  return date.toISOString().slice(0, 10)
}
