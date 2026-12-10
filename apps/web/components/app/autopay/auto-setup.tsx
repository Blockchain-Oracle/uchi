"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { AutoSchedule, AutoTopupView } from "@uchi/api"
import { nextRuns, parseNaira, parseUsd, runsPer30Days, usdForKobo } from "@uchi/core"
import { t } from "@uchi/i18n"
import { CalendarClock, ShieldCheck } from "lucide-react"
import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import { Toggle } from "@/components/app/card/new-card"
import { BillLine } from "@/components/ui/bill-line"
import { BillerLogo, billerName } from "@/components/ui/biller"
import { Button } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { field } from "@/components/ui/field"
import { Sheet } from "@/components/ui/sheet"
import { runDate, scheduleWords, weekdayName } from "@/lib/app/auto"
import { useHref } from "@/lib/app/base"
import { api, type Condition, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { naira, usd } from "@/lib/app/format"
import { signAuto } from "@/lib/app/ops"
import { useMethodName } from "@/lib/app/passkey"

export type SetupBill = {
  id: string
  label: string
  kind: string
  serviceId: string
  last4: string
  verifiedName: string | null
}

type Every = AutoSchedule["every"]
const DAY = 86_400_000
const lagosNow = () => new Date(Date.now() + 3_600_000)

/**
 * Turn on (or Change) an auto top-up (acceptance/S06.md D-S06-7): what each run buys, when, the 30-day ceiling, the
 * end and the heads-up, read back in one block, then one Face ID. The ceiling is the cap Aevum enforces; the
 * schedule is ours.
 */
export function AutoSetup({
  open,
  onClose,
  bill,
  existing,
  prefill,
}: {
  open: boolean
  onClose: () => void
  bill: SetupBill
  existing?: AutoTopupView | null
  prefill?: { kobo?: string | null; plan?: string | null }
}) {
  const href = useHref()
  const router = useRouter()
  const qc = useQueryClient()
  const method = useMethodName()
  const tvBox = bill.kind === "tv" && bill.serviceId !== "showmax"
  const planOnly = bill.kind === "data" || bill.serviceId === "showmax"
  const rate = useQuery({
    queryKey: keys.rate,
    queryFn: api.rate,
    staleTime: 30_000,
    enabled: open,
  })
  const cat = useQuery({
    queryKey: keys.catalogue(bill.kind),
    queryFn: () => api.catalogue(bill.kind),
    enabled: open && (planOnly || tvBox),
    staleTime: 60_000,
  })
  const plans = (cat.data?.plans ?? []).filter((p) => p.serviceId === bill.serviceId)

  const [mode, setMode] = useState<"amount" | "plan">(planOnly ? "plan" : "amount")
  const [amount, setAmount] = useState("")
  const [plan, setPlan] = useState("")
  const [every, setEvery] = useState<Every>("month")
  const [day, setDay] = useState(1)
  const [weekday, setWeekday] = useState(1)
  const [anchor, setAnchor] = useState("")
  const [ceiling, setCeiling] = useState("")
  const [ceilingTouched, setCeilingTouched] = useState(false)
  // Change opens on the limit already on Aevum and keeps it until the amount or schedule changes ("" = not read yet)
  const [keptFor, setKeptFor] = useState<string | null>(null)
  const [ends, setEnds] = useState<"year" | "date">("year")
  const [endDate, setEndDate] = useState("")
  const [headsUp, setHeadsUp] = useState(true)
  const [busy, setBusy] = useState<null | "sign" | "send">(null)
  const [note, setNote] = useState<Condition | { kind: "text"; text: string } | null>(null)

  // fill the form each time it opens: the auto top-up being changed, or the last amount, or sensible dates
  useEffect(() => {
    if (!open) return
    const now = lagosNow()
    const tomorrow = new Date(now.getTime() + DAY).toISOString().slice(0, 10)
    setNote(null)
    setBusy(null)
    if (existing) {
      const s = existing.schedule
      setEvery(s.every)
      if (s.every === "month") setDay(s.day)
      if (s.every === "week") setWeekday(s.weekday)
      setAnchor(s.every === "2weeks" ? s.anchor : tomorrow)
      setMode(existing.plan ? "plan" : "amount")
      setPlan(existing.plan ?? "")
      setAmount(existing.plan ? "" : String(Number(existing.kobo) / 100))
      setCeiling((Number(existing.ceiling) / 1e6).toFixed(2))
      setCeilingTouched(false)
      setKeptFor("")
      setHeadsUp(existing.headsUp)
      setEnds("date")
      setEndDate(existing.endsAt.slice(0, 10))
      return
    }
    setEvery("month")
    setDay(Math.min(28, now.getUTCDate()))
    setWeekday(now.getUTCDay())
    setAnchor(tomorrow)
    setMode(planOnly || (tvBox && prefill?.plan) ? "plan" : "amount")
    setPlan(prefill?.plan ?? "")
    setAmount(prefill?.kobo && !prefill.plan ? String(Number(prefill.kobo) / 100) : "")
    setCeiling("")
    setCeilingTouched(false)
    setKeptFor(null)
    setHeadsUp(true)
    setEnds("year")
    setEndDate(new Date(now.getTime() + 180 * DAY).toISOString().slice(0, 10))
  }, [open, existing, prefill?.kobo, prefill?.plan, planOnly, tvBox])

  const schedule: AutoSchedule =
    every === "month"
      ? { every, day }
      : every === "week"
        ? { every, weekday }
        : every === "2weeks"
          ? { every, anchor: anchor || lagosNow().toISOString().slice(0, 10) }
          : { every, daysBefore: 2 }

  const kobo =
    mode === "plan"
      ? (plans.find((p) => p.code === plan)?.kobo ?? null)
      : parseNaira(amount)?.toString()
  const r = rate.data ? { scaled: BigInt(rate.data.scaled), decimals: rate.data.decimals } : null
  const runUsd = kobo && BigInt(kobo) > 0n && r ? usdForKobo(BigInt(kobo), r) : null
  const suggested = runUsd ? runUsd * 2n * BigInt(runsPer30Days(schedule)) : null

  // the ceiling follows the amount until the person types their own; on Change, once the terms move from where they were
  const termsKey = `${kobo ?? ""}|${JSON.stringify(schedule)}`
  useEffect(() => {
    if (ceilingTouched || !suggested) return
    if (keptFor === "") return setKeptFor(termsKey)
    if (keptFor !== null) {
      if (keptFor === termsKey) return
      setKeptFor(null)
    }
    setCeiling((Number(suggested) / 1e6).toFixed(2))
  }, [suggested, ceilingTouched, keptFor, termsKey])
  const following = !ceilingTouched && keptFor === null

  const cap = parseUsd(ceiling)
  // the next three runs, exactly as the scheduler will compute them
  // a change starts after the last date that ran (Run now takes one early), as the server does
  const from = Math.max(Date.now(), ...(existing?.runs ?? []).map((r) => Date.parse(r.slotAt)))
  const dates = every === "tv-due" ? [] : nextRuns(schedule, from, 3)
  const endsAt =
    ends === "year" ? null : endDate ? new Date(`${endDate}T22:59:59Z`).toISOString() : null

  // what's wrong before Face ID, in words, beside the field
  const problem =
    mode === "plan" && !plan
      ? t("auto.setup.pickPlan")
      : mode === "amount" && (!kobo || BigInt(kobo) <= 0n)
        ? t("auto.setup.typeAmount")
        : !cap || (runUsd && cap < runUsd)
          ? t("auto.setup.ceilingLow", { usd: usd(runUsd ?? 0n) })
          : ends === "date" && (!endDate || (dates[0] && Date.parse(endsAt ?? "") <= dates[0]))
            ? t("auto.setup.endEarly")
            : null

  async function turnOn() {
    if (problem || !kobo || !cap) return
    setNote(null)
    setBusy("sign")
    const prepared = await api
      .autoPrepare({
        savedBillId: bill.id,
        ...(mode === "plan" ? { plan } : { kobo }),
        schedule,
        ceiling: cap.toString(),
        endsAt,
        headsUp,
        ...(existing ? { autoTopupId: existing.id } : {}),
      })
      .catch(() => null)
    if (!prepared) {
      setBusy(null)
      setNote({ kind: "text", text: t("auto.setup.failed") })
      return
    }
    const out = await signAuto(prepared, () => setBusy("send"))
    setBusy(null)
    if (out.kind === "done" || out.kind === "slow") {
      void qc.invalidateQueries({ queryKey: keys.autos })
      void qc.invalidateQueries({ queryKey: keys.savedBills })
      void qc.invalidateQueries({ queryKey: keys.savedBill(bill.id) })
      if (existing) void qc.invalidateQueries({ queryKey: keys.auto(existing.id) })
      onClose()
      if (out.autoTopupId) router.push(href(`/autopay/${out.autoTopupId}`))
      return
    }
    setNote(
      out.kind === "condition"
        ? out
        : {
            kind: "text",
            text: out.kind === "cancelled" ? t("auto.setup.cancelled") : t("auto.setup.failed"),
          },
    )
  }

  const tabs: { id: Every; label: string }[] = [
    { id: "month", label: t("auto.setup.month") },
    { id: "week", label: t("auto.setup.week") },
    { id: "2weeks", label: t("auto.setup.2weeks") },
    ...(tvBox ? [{ id: "tv-due" as const, label: t("auto.setup.tvDue") }] : []),
  ]

  return (
    <Sheet
      open={open}
      onClose={onClose}
      locked={busy !== null}
      title={existing ? t("auto.setup.changeTitle") : t("auto.setup.title")}
    >
      <div className="flex flex-col gap-6">
        <div className="flex items-center gap-3 rounded-lg bg-paper p-3">
          <BillerLogo serviceId={bill.serviceId} kind={bill.kind} tile size="size-11" />
          <div className="min-w-0">
            <p className="truncate font-semibold">{bill.label}</p>
            {/* the biller may be cut on a narrow screen, the last four never are */}
            <BillLine
              parts={[billerName(bill.serviceId)]}
              last4={bill.last4}
              className="text-body-sm text-mute"
            />
            {bill.verifiedName ? (
              <p className="truncate text-body-sm text-mute">{bill.verifiedName}</p>
            ) : null}
          </div>
        </div>

        {/* 1 · what each run buys */}
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-[15px] font-semibold">{t("auto.setup.what")}</legend>
          {tvBox ? (
            <Chips
              value={mode}
              onChange={(v) => setMode(v as "amount" | "plan")}
              options={[
                { id: "amount", label: t("auto.setup.renew") },
                { id: "plan", label: t("auto.setup.plan") },
              ]}
            />
          ) : null}
          {mode === "plan" ? (
            <select
              aria-label={t("auto.setup.plan")}
              value={plan}
              onChange={(e) => setPlan(e.target.value)}
              className={cn(field, "w-full")}
            >
              <option value="">
                {cat.isPending ? t("auto.setup.loadingPlans") : t("auto.setup.pickPlan")}
              </option>
              {plans.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name} · {naira(p.kobo)}
                </option>
              ))}
            </select>
          ) : (
            <label className="flex items-center gap-2 rounded-md border border-input bg-card px-4 focus-within:border-ink focus-within:ring-3 focus-within:ring-ink/15">
              <span className="sr-only">{t("auto.setup.amount")}</span>
              <span aria-hidden className="text-[18px] text-mute">
                ₦
              </span>
              <input
                inputMode="decimal"
                value={amount}
                onChange={(e) =>
                  setAmount(
                    e.target.value.replace(/[^\d.]/g, "").replace(/^(\d*\.\d{0,2}).*$/, "$1"),
                  )
                }
                placeholder="100"
                className="amount h-14 min-w-0 flex-1 bg-transparent text-[18px] font-semibold outline-none"
              />
              {runUsd ? (
                <span className="amount shrink-0 text-body-sm text-mute">
                  {t("auto.setup.about", { usd: usd(runUsd) })}
                </span>
              ) : null}
            </label>
          )}
        </fieldset>

        {/* 2 · when */}
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-[15px] font-semibold">{t("auto.setup.when")}</legend>
          <Chips value={every} onChange={(v) => setEvery(v as Every)} options={tabs} />
          {every === "month" ? (
            <label className="flex items-center gap-3 text-body-md">
              {t("auto.setup.onDay")}
              <select
                value={day}
                onChange={(e) => setDay(Number(e.target.value))}
                className={cn(field, "h-11 w-24")}
              >
                {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
          ) : every === "week" ? (
            <label className="flex items-center gap-3 text-body-md">
              {t("auto.setup.onWeekday")}
              <select
                value={weekday}
                onChange={(e) => setWeekday(Number(e.target.value))}
                className={cn(field, "h-11 w-40")}
              >
                {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                  <option key={d} value={d}>
                    {weekdayName(d)}
                  </option>
                ))}
              </select>
            </label>
          ) : every === "2weeks" ? (
            <label className="flex flex-wrap items-center gap-3 text-body-md">
              {t("auto.setup.startOn")}
              <input
                type="date"
                value={anchor}
                min={new Date(lagosNow().getTime() + DAY).toISOString().slice(0, 10)}
                onChange={(e) => setAnchor(e.target.value)}
                className={cn(field, "h-11 w-44")}
              />
            </label>
          ) : (
            <p className="text-body-sm text-pretty text-mute">
              {t("auto.setup.tvLine", { biller: billerName(bill.serviceId) })}
            </p>
          )}
          {dates.length ? (
            <p className="flex items-start gap-2 text-body-sm text-mute">
              <CalendarClock className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                {t("auto.setup.next")}{" "}
                <span className="font-semibold text-ink">
                  {dates.map((d) => runDate(d)).join(" · ")}
                </span>
              </span>
            </p>
          ) : null}
        </fieldset>

        {/* 3 · the ceiling, enforced on Aevum */}
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-[15px] font-semibold">{t("auto.setup.ceiling")}</legend>
          <label className="flex items-center gap-2 rounded-md border border-input bg-card px-4 focus-within:border-ink focus-within:ring-3 focus-within:ring-ink/15">
            <span className="sr-only">{t("auto.setup.ceiling")}</span>
            <span aria-hidden className="text-[18px] text-mute">
              $
            </span>
            <input
              inputMode="decimal"
              value={ceiling}
              onChange={(e) => {
                setCeilingTouched(true)
                setCeiling(
                  e.target.value.replace(/[^\d.]/g, "").replace(/^(\d*\.\d{0,2}).*$/, "$1"),
                )
              }}
              placeholder="0.20"
              className="amount h-14 min-w-0 flex-1 bg-transparent text-[18px] font-semibold outline-none"
            />
            <span className="shrink-0 text-body-sm text-mute">{t("auto.setup.each30")}</span>
          </label>
          <p className="text-body-sm text-pretty text-mute">
            {following ? t("auto.setup.ceilingLine") : t("auto.setup.ceilingLineOwn")}
          </p>
        </fieldset>

        {/* 4 · ends, heads-up */}
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-[15px] font-semibold">{t("auto.setup.ends")}</legend>
          <Chips
            value={ends}
            onChange={(v) => setEnds(v as "year" | "date")}
            options={[
              { id: "year", label: t("auto.setup.endsYear") },
              { id: "date", label: t("auto.setup.endsDate") },
            ]}
          />
          {ends === "date" ? (
            <input
              type="date"
              aria-label={t("auto.setup.endsDate")}
              value={endDate}
              min={new Date(lagosNow().getTime() + DAY).toISOString().slice(0, 10)}
              onChange={(e) => setEndDate(e.target.value)}
              className={cn(field, "h-11 w-44")}
            />
          ) : null}
          <Toggle
            id="auto-heads-up"
            on={headsUp}
            onChange={setHeadsUp}
            label={t("auto.setup.headsUp")}
            line={headsUp ? t("auto.setup.headsUpOn") : t("auto.setup.headsUpOff")}
          />
        </fieldset>

        {/* the read-back: exactly what Face ID agrees to */}
        <div className="flex flex-col gap-2 rounded-lg border border-rule bg-paper p-4 text-body-sm">
          <p className="label text-mute">{t("auto.setup.readBack")}</p>
          <p className="text-[15px] text-pretty">
            {t("auto.setup.readLine", {
              amount:
                mode === "plan"
                  ? (plans.find((p) => p.code === plan)?.name ?? "…")
                  : kobo
                    ? naira(kobo)
                    : "…",
              label: bill.label,
              // "Every Friday" mid-sentence: only its first letter drops, never the day's
              when: lowerFirst(scheduleWords(schedule)),
            })}
          </p>
          <p className="text-pretty text-mute">
            {t("auto.setup.readCap", {
              cap: cap ? usd(cap) : "…",
              until: endsAt ? runDate(endsAt) : t("auto.setup.aYear"),
            })}
          </p>
          <p className="flex items-start gap-2 text-pretty text-mute">
            <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t("auto.setup.readKey", { label: bill.label })}
          </p>
        </div>

        {note ? (
          note.kind === "condition" ? (
            <ConditionLine id={note.id} values={note.values} />
          ) : (
            <p role="status" className="text-body-sm">
              {note.text}
            </p>
          )
        ) : problem && (amount || plan || ceiling) ? (
          <p className="text-body-sm text-mute">{problem}</p>
        ) : null}

        <Button size="lg" onClick={() => void turnOn()} disabled={!!problem} busy={busy !== null}>
          {busy === "send"
            ? t("auto.setup.sending")
            : existing
              ? t("auto.setup.save", { method })
              : t("auto.setup.turnOn", { method })}
        </Button>
      </div>
    </Sheet>
  )
}

/** A row of choices, one picked. */
export function Chips({
  value,
  onChange,
  options,
}: {
  value: string
  onChange: (v: string) => void
  options: { id: string; label: string }[]
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn(
            "inline-flex h-10 items-center rounded-full px-4 text-[14px] font-semibold whitespace-nowrap transition-colors",
            value === o.id ? "bg-ink text-on-ink" : "bg-wash text-ink hover:bg-rule",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)
