/**
 * Auto top-ups in words (acceptance/S06.md D-S06-2, D-S06-6): the schedule, the state, the run dates. Dates are Lagos
 * dates in one locale, so the server and the browser write the same words (the S05 hydration lesson).
 */
import type { AutoSchedule, AutoTopupView } from "@uchi/api"
import { lang, localeTag, t, tMaybe } from "@uchi/i18n"
import { naira } from "./format"

const LAGOS = "Africa/Lagos"

/** "Mon 12 Jan" (the year only when it isn't this one): a run's Lagos date. */
export function runDate(at: string | number): string {
  const d = new Date(at)
  const sameYear =
    new Intl.DateTimeFormat(localeTag(), { year: "numeric", timeZone: LAGOS }).format(d) ===
    new Intl.DateTimeFormat(localeTag(), { year: "numeric", timeZone: LAGOS }).format(new Date())
  return new Intl.DateTimeFormat(localeTag(), {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: LAGOS,
  })
    .format(d)
    .replace(",", "") // "Fri, 1 Jan 2027" with a year; "Fri 1 Jan 2027" like the dates without one
    .replace(/ /g, "\u00a0") // a date never breaks across lines
}

/** "Monday": a weekday's name, 0 = Sunday. */
export function weekdayName(day: number): string {
  // 4 Jan 1970 was a Sunday
  return new Intl.DateTimeFormat(localeTag(), { weekday: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(1970, 0, 4 + day)),
  )
}

/** "10th": a day of the month as people say it, in the reader's language ("1er" and "10" in French, "10" in Swahili). */
export function nth(day: number): string {
  if (lang() === "fr") return day === 1 ? "1er" : String(day)
  if (lang() === "sw") return String(day)
  const tens = day % 100
  if (tens >= 11 && tens <= 13) return `${day}th`
  return `${day}${{ 1: "st", 2: "nd", 3: "rd" }[day % 10] ?? "th"}`
}

/** "Every month on the 10th", "Every Monday", "Every 2 weeks on Monday", "2 days before it's due". */
export function scheduleWords(s: AutoSchedule): string {
  switch (s.every) {
    case "month":
      return t("auto.every.month", { day: nth(s.day) })
    case "week":
      return t("auto.every.week", { weekday: weekdayName(s.weekday) })
    case "2weeks":
      return t("auto.every.2weeks", {
        weekday: weekdayName(new Date(`${s.anchor}T12:00:00Z`).getUTCDay()),
      })
    case "tv-due":
      return t("auto.every.tv", { n: String(s.daysBefore) })
  }
}

/** What each run buys: "₦100" or the plan's name. */
export function runAmount(a: Pick<AutoTopupView, "kobo" | "planName">): string {
  return a.planName ?? naira(a.kobo)
}

/** A status is a word and an icon (DESIGN: green is only for delivered and money in, so "On" is a neutral chip). */
export type AutoStatus = {
  word: string
  tone: "on" | "wait" | "needs" | "off"
  icon: "on" | "due" | "wait" | "needs" | "paused" | "stopped" | "ended" | "failed" | "skipped"
}

/** A run on its way reads as its payment does ("Held", "Taking longer"), never a word of its own beside it. */
export function runningWord(a: AutoTopupView): string {
  const status = a.runs.find((r) => r.paymentId === a.runningPaymentId)?.status
  return (status && tMaybe(`status.${status}`)) || t("auto.state.running")
}

export function autoStatus(a: AutoTopupView): AutoStatus {
  if (a.runningPaymentId) return { word: runningWord(a), tone: "wait", icon: "wait" }
  switch (a.state) {
    case "signing":
      return { word: t("auto.state.signing"), tone: "wait", icon: "wait" }
    case "stopping":
      return { word: t("auto.state.stopping"), tone: "wait", icon: "wait" }
    case "paused":
      return { word: t("auto.state.paused"), tone: "off", icon: "paused" }
    case "needs":
      return { word: t("auto.state.needs"), tone: "needs", icon: "needs" }
    case "stopped":
      return { word: t("auto.state.stopped"), tone: "off", icon: "stopped" }
    case "ended":
      return { word: t("auto.state.ended"), tone: "off", icon: "ended" }
    case "failed":
      return { word: t("auto.state.failed"), tone: "off", icon: "failed" }
    default:
      if (a.skippedRunAt) return { word: t("auto.state.skipped"), tone: "off", icon: "skipped" }
      if (a.dueSoon) return { word: t("auto.state.dueSoon"), tone: "on", icon: "due" }
      return { word: t("auto.state.active"), tone: "on", icon: "on" }
  }
}

/** It can still run (or will again once someone acts). */
export const autoLive = (a: AutoTopupView) =>
  a.state === "active" || a.state === "paused" || a.state === "needs" || a.state === "signing"
