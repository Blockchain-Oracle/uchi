"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { AutoRunView } from "@uchi/api"
import { AEVUM_EXPLORER_URL } from "@uchi/config"
import { t, tMaybe } from "@uchi/i18n"
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarCheck,
  CalendarClock,
  CalendarX,
  CircleAlert,
  CircleStop,
  CircleX,
  Clock,
  KeyRound,
  Pause,
  Play,
  SkipForward,
  Zap,
} from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { AddMoney } from "@/components/app/add-money"
import { useMe } from "@/components/app/providers"
import { Last4 } from "@/components/ui/bill-line"
import { BillerLogo, billerName } from "@/components/ui/biller"
import { Button, ButtonLink } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { Label, Panel, SectionTitle, Skeleton } from "@/components/ui/panel"
import { Sheet } from "@/components/ui/sheet"
import { StatusPill } from "@/components/ui/status-pill"
import {
  autoLive,
  autoStatus,
  runAmount,
  runDate,
  runningWord,
  scheduleWords,
} from "@/lib/app/auto"
import { useHref } from "@/lib/app/base"
import { shortDate } from "@/lib/app/card"
import { api, type Condition, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { clock, shortAddress, usd } from "@/lib/app/format"
import { signAuto } from "@/lib/app/ops"
import { useMethodName } from "@/lib/app/passkey"
import { AutoSetup } from "./auto-setup"

const tx = (hash: string) => `${AEVUM_EXPLORER_URL}/tx/${hash}`

/**
 * An auto top-up's page (`/autopay/at_…`, acceptance/S06.md D-S06-6): its state and the next run with Skip, what it
 * needs from you, its terms (the cap Aevum enforces, what this period spent), Pause, Change, Stop, Run the next one
 * now on the test network, and every run with its payment.
 */
export function AutoPage({ id }: { id: string }) {
  const me = useMe().data
  const href = useHref()
  const qc = useQueryClient()
  const method = useMethodName()
  const member = me?.signedIn === true
  const q = useQuery({
    queryKey: keys.auto(id),
    queryFn: () => api.auto(id),
    enabled: member,
    retry: false,
    refetchInterval: (query) => {
      const a = query.state.data
      return a && (a.runningPaymentId || a.state === "signing" || a.state === "stopping")
        ? 2_000
        : 15_000
    },
  })
  const [sheet, setSheet] = useState<null | "stop" | "change" | "again" | "add">(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<Condition | { kind: "text"; text: string } | null>(null)

  if (me && !member)
    return <Panel className="mt-6 text-center text-body-md">{t("auto.signedOut")}</Panel>
  if (q.isError) return <Panel className="mt-6 text-center text-body-md">{t("auto.missing")}</Panel>
  if (!q.data) return <Skeleton className="h-72 w-full rounded-xl" />
  const a = q.data
  const status = autoStatus(a)
  const live = autoLive(a)
  const setupBill = {
    id: a.bill.id,
    label: a.bill.label,
    kind: a.bill.kind,
    serviceId: a.bill.serviceId,
    last4: a.bill.numberLast4,
    verifiedName: a.bill.verifiedName,
  }
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: keys.auto(id) })
    void qc.invalidateQueries({ queryKey: keys.autos })
  }

  async function act(what: "skip" | "unskip" | "pause" | "resume" | "run-now" | "confirm-name") {
    setBusy(what)
    setNote(null)
    const out = await api.autoAct(id, what).catch(() => null)
    setBusy(null)
    if (!out) setNote({ kind: "text", text: t("auto.failed") })
    else if (out.kind === "condition") setNote(out)
    await refresh()
  }

  async function stop() {
    setBusy("stop")
    setNote(null)
    const prepared = await api.autoStop(id).catch(() => null)
    if (!prepared) {
      setBusy(null)
      setNote({ kind: "text", text: t("auto.failed") })
      return
    }
    const out = await signAuto(prepared)
    setBusy(null)
    if (out.kind === "done" || out.kind === "slow") {
      setSheet(null)
      await refresh()
      return
    }
    setNote(
      out.kind === "condition"
        ? out
        : { kind: "text", text: out.kind === "cancelled" ? t("auto.cancelled") : t("auto.failed") },
    )
  }

  const spent = a.spent !== null ? BigInt(a.spent) : null
  const cap = BigInt(a.ceiling)

  return (
    <div className="flex w-full flex-col gap-6">
      <header className="flex flex-col gap-4">
        <Link
          href={href("/autopay?tab=auto")}
          className="inline-flex w-fit items-center gap-1.5 text-body-sm font-semibold text-mute hover:text-ink"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {t("auto.back")}
        </Link>
        <div className="flex items-start gap-4">
          <BillerLogo serviceId={a.bill.serviceId} kind={a.bill.kind} size="size-14" />
          <div className="min-w-0 flex-1">
            <p className="label text-mute">{t("auto.kicker")}</p>
            <h1 className="font-display text-page-title text-balance">{a.bill.label}</h1>
            <p className="mt-1 text-body-sm text-mute">
              {billerName(a.bill.serviceId)} · <Last4 n={a.bill.numberLast4} />
              {a.bill.verifiedName ? ` · ${a.bill.verifiedName}` : ""}
            </p>
            <p className="mt-2 flex flex-wrap items-center gap-2">
              <Pill status={status} />
              <span className="text-body-sm font-semibold">
                {runAmount(a)} · {scheduleWords(a.schedule)}
              </span>
            </p>
          </div>
        </div>
      </header>

      {/* what it needs from you: nothing moved, and how to fix it */}
      {/* paused by you: nothing runs, so what the next run would need waits too (a changed name keeps its card: it's the fix) */}
      {a.needs && !(a.state === "paused" && a.pausedBy === "person") ? (
        <Panel className="flex flex-col gap-3 border-warning/40 bg-butter/40">
          <p className="flex items-start gap-2 text-[16px] font-semibold text-pretty">
            <CircleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
            {tMaybe(`auto.needs.${a.needs.id}`, a.needs.values) ??
              tMaybe(`condition.${a.needs.id}`, a.needs.values) ??
              a.needs.id}
          </p>
          <p className="text-body-sm text-mute">
            {t("auto.needs.nothingMoved", { date: clock(a.needs.at) })}
          </p>
          <div className="flex flex-wrap gap-2">
            {a.needs.id === "balance-low" ? (
              <>
                <Button onClick={() => setSheet("add")}>{t("condition.balance-low.fix")}</Button>
                <ButtonLink variant="secondary" href={href(`/bills/${a.bill.id}`)}>
                  {t("auto.needs.ask")}
                </ButtonLink>
              </>
            ) : a.needs.id === "name-changed" ? (
              <>
                <Button busy={busy === "confirm-name"} onClick={() => void act("confirm-name")}>
                  {t("auto.needs.confirmName")}
                </Button>
                <Button variant="secondary" onClick={() => setSheet("stop")}>
                  {t("auto.stop")}
                </Button>
              </>
            ) : a.needs.id === "cap-reached" ? (
              <Button onClick={() => setSheet("change")}>{t("auto.needs.raise")}</Button>
            ) : null}
          </div>
        </Panel>
      ) : null}

      {/* the next run, or the one running now */}
      {live ? (
        <Panel className="flex flex-col gap-4">
          {a.runningPaymentId ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-2 text-[16px] font-semibold">
                <Zap className="size-5" aria-hidden />
                {t("auto.running", { state: runningWord(a) })}
              </p>
              <ButtonLink variant="secondary" href={href(`/payments/${a.runningPaymentId}`)}>
                {t("auto.openPayment")}
              </ButtonLink>
            </div>
          ) : a.state === "paused" ? (
            <div className="flex flex-col gap-1">
              <p className="text-[16px] font-semibold">
                {a.pausedBy === "name-changed" ? t("auto.paused.name") : t("auto.paused.you")}
              </p>
              <p className="text-body-sm text-pretty text-mute">{t("auto.paused.line")}</p>
            </div>
          ) : a.nextRunAt ? (
            <div className="flex flex-col gap-1">
              <Label>{a.dueSoon ? t("auto.next.soon") : t("auto.next.title")}</Label>
              <p className="font-display text-[24px] leading-tight font-semibold tracking-[-0.03em]">
                {runDate(a.nextRunAt)} · {t("auto.next.at")}
              </p>
              <p className="text-body-sm text-mute">
                {runAmount(a)}
                {a.usdEstimate ? ` · ${t("auto.about", { usd: usd(a.usdEstimate) })}` : ""}
              </p>
            </div>
          ) : (
            <p className="text-body-md text-mute">{t("auto.next.none")}</p>
          )}
          {a.skippedRunAt ? (
            <p className="flex items-center gap-2 text-body-sm">
              <SkipForward className="size-4" aria-hidden />
              {t("auto.skipped", { date: runDate(a.skippedRunAt) })}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {/* skipping is the fix too when the next one needs you (it clears a low balance for that date) */}
            {(a.state === "active" || a.state === "needs") && !a.runningPaymentId ? (
              a.skippedRunAt ? (
                <Button
                  variant="secondary"
                  busy={busy === "unskip"}
                  onClick={() => void act("unskip")}
                >
                  {t("auto.unskip")}
                </Button>
              ) : a.nextRunAt ? (
                <Button variant="secondary" busy={busy === "skip"} onClick={() => void act("skip")}>
                  <SkipForward className="size-4" aria-hidden />
                  {a.dueSoon ? t("auto.skipThis") : t("auto.skipNext")}
                </Button>
              ) : null
            ) : null}
            {a.state === "paused" ? (
              <Button busy={busy === "resume"} onClick={() => void act("resume")}>
                <Play className="size-4" aria-hidden />
                {t("auto.resume")}
              </Button>
            ) : a.state === "active" || a.state === "needs" ? (
              <Button variant="quiet" busy={busy === "pause"} onClick={() => void act("pause")}>
                <Pause className="size-4" aria-hidden />
                {t("auto.pause")}
              </Button>
            ) : null}
          </div>
          {a.canRunNow ? (
            <div className="flex flex-col gap-2 rounded-lg bg-paper p-4">
              <p className="text-body-sm text-pretty text-mute">{t("auto.runNow.line")}</p>
              <Button
                className="w-fit"
                // one ink action per view: while something needs you, its fix is the ink one
                variant={a.needs ? "secondary" : "primary"}
                busy={busy === "run-now"}
                onClick={() => void act("run-now")}
              >
                <Zap className="size-4" aria-hidden />
                {t("auto.runNow")}
              </Button>
            </div>
          ) : null}
          {note ? <Note note={note} /> : null}
        </Panel>
      ) : (
        <Panel className="flex flex-col gap-3">
          <p className="text-[16px] font-semibold">
            {a.state === "stopped"
              ? a.stoppedBy === "delete"
                ? t("auto.stopped.delete")
                : t("auto.stopped.you", { date: shortDate(a.stoppedAt ?? a.endsAt) })
              : a.state === "ended"
                ? t("auto.ended", { date: shortDate(a.endedAt ?? a.endsAt) })
                : a.state === "stopping"
                  ? t("auto.state.stopping")
                  : t("auto.state.failed")}
          </p>
          {a.state === "stopped" || a.state === "ended" || a.state === "failed" ? (
            <Button className="w-fit" onClick={() => setSheet("again")}>
              {t("auto.again")}
            </Button>
          ) : null}
        </Panel>
      )}

      {/* the terms: the schedule is ours, the cap is Aevum's */}
      <section className="flex flex-col gap-3">
        <SectionTitle>
          {live
            ? t("auto.terms")
            : (tMaybe(`auto.terms.before.${a.state}`) ?? t("auto.terms.before.failed"))}
        </SectionTitle>
        <Panel className="flex flex-col divide-y divide-rule p-0 sm:p-0">
          <Term label={t("auto.terms.each")}>
            {runAmount(a)}
            {a.usdEstimate ? (
              <span className="text-mute"> · {t("auto.about", { usd: usd(a.usdEstimate) })}</span>
            ) : null}
          </Term>
          <Term label={t("auto.terms.when")}>
            {scheduleWords(a.schedule)}
            {a.nextRuns.length ? (
              <span className="mt-0.5 block text-body-sm text-mute">
                {a.nextRuns.map((d) => runDate(d)).join(" · ")}
              </span>
            ) : a.schedule.every === "tv-due" ? (
              <span className="mt-0.5 block text-body-sm text-mute">
                {a.dueDate
                  ? t("auto.terms.due", { date: runDate(a.dueDate) })
                  : t("auto.terms.dueUnknown")}
              </span>
            ) : null}
          </Term>
          <Term label={t("auto.terms.cap")}>
            {t("auto.terms.capLine", { cap: usd(cap) })}
            {spent !== null && live ? (
              <span className="mt-2 flex max-w-sm items-center gap-3">
                <span aria-hidden className="h-1.5 flex-1 overflow-hidden rounded-full bg-wash">
                  <span
                    className="block h-full rounded-full bg-ink"
                    style={{
                      width: `${cap > 0n ? Math.min(100, Number((spent * 100n) / cap)) : 0}%`,
                    }}
                  />
                </span>
                <span className="shrink-0 text-body-sm font-medium">
                  {t("auto.terms.spent", { spent: usd(spent), cap: usd(cap) })}
                </span>
              </span>
            ) : null}
            {a.periodEndsAt && live ? (
              <span className="mt-1 block text-body-sm text-mute">
                {t("auto.terms.period", { date: shortDate(a.periodEndsAt) })}
              </span>
            ) : null}
          </Term>
          <Term label={t("auto.terms.ends")}>{shortDate(a.endsAt)}</Term>
          {live ? (
            <Term label={t("auto.terms.headsUp")}>
              {a.headsUp ? t("auto.terms.headsUpOn") : t("auto.terms.headsUpOff")}
            </Term>
          ) : null}
          <Term label={t("auto.terms.key")}>
            <span className="flex items-start gap-2">
              <KeyRound className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                {live ? t("auto.terms.keyLine") : t("auto.terms.keyLinePast")}{" "}
                <a
                  href={`${AEVUM_EXPLORER_URL}/address/${a.keeper}`}
                  target="_blank"
                  rel="noopener"
                  className="digits font-semibold underline-offset-4 hover:underline"
                >
                  {shortAddress(a.keeper)}
                </a>
              </span>
            </span>
          </Term>
          {a.approveTx || a.revokeTx ? (
            <Term label={t("auto.terms.onAevum")}>
              <span className="flex flex-wrap gap-x-4 gap-y-1">
                {a.approveTx ? (
                  <a
                    href={tx(a.approveTx)}
                    target="_blank"
                    rel="noopener"
                    className="inline-flex items-center gap-1 font-semibold underline-offset-4 hover:underline"
                  >
                    {t("auto.terms.approved")}
                    <ArrowUpRight className="size-4" aria-hidden />
                  </a>
                ) : null}
                {a.revokeTx ? (
                  <a
                    href={tx(a.revokeTx)}
                    target="_blank"
                    rel="noopener"
                    className="inline-flex items-center gap-1 font-semibold underline-offset-4 hover:underline"
                  >
                    {t("auto.terms.revoked")}
                    <ArrowUpRight className="size-4" aria-hidden />
                  </a>
                ) : null}
              </span>
            </Term>
          ) : null}
        </Panel>
        {a.state === "active" || a.state === "paused" || a.state === "needs" ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setSheet("change")}>
              {t("auto.change")}
            </Button>
            <Button variant="secondary" onClick={() => setSheet("stop")}>
              {t("auto.stop")}
            </Button>
          </div>
        ) : null}
      </section>

      <section className="flex flex-col gap-3">
        <SectionTitle>{t("auto.runs")}</SectionTitle>
        {a.runs.length ? (
          <ul className="divide-y divide-rule overflow-hidden rounded-xl border border-rule bg-card">
            {a.runs.map((r) => (
              <RunRow key={r.id} r={r} />
            ))}
          </ul>
        ) : (
          <p className="text-body-md text-mute">{t("auto.runs.none")}</p>
        )}
      </section>

      <Sheet
        open={sheet === "stop"}
        onClose={() => setSheet(null)}
        locked={busy === "stop"}
        title={t("auto.stop.title", { label: a.bill.label })}
      >
        <div className="flex flex-col gap-4">
          <p className="text-body-md text-pretty">{t("auto.stop.body")}</p>
          {note && sheet === "stop" ? <Note note={note} /> : null}
          <Button size="lg" busy={busy === "stop"} onClick={() => void stop()}>
            {t("auto.stop.cta", { method })}
          </Button>
          <Button
            variant="quiet"
            size="lg"
            onClick={() => setSheet(null)}
            disabled={busy === "stop"}
          >
            {t("auto.stop.keep")}
          </Button>
        </div>
      </Sheet>
      <AutoSetup
        open={sheet === "change" || sheet === "again"}
        onClose={() => setSheet(null)}
        bill={setupBill}
        existing={sheet === "change" ? a : null}
        prefill={{ kobo: a.kobo, plan: a.plan }}
      />
      <AddMoney open={sheet === "add"} onClose={() => setSheet(null)} />
    </div>
  )
}

const PILL_ICON = {
  on: CalendarCheck,
  due: Clock,
  needs: CircleAlert,
  paused: Pause,
  stopped: CircleStop,
  ended: CalendarX,
  failed: CircleX,
  skipped: SkipForward,
} as const

/** Icon and word, as every status in the app: ink on `wash` while it runs, `butter` when it needs you, `mute` when off. */
function Pill({ status }: { status: ReturnType<typeof autoStatus> }) {
  const Icon = status.icon === "wait" ? null : PILL_ICON[status.icon]
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold whitespace-nowrap",
        status.tone === "needs"
          ? "bg-butter text-ink"
          : status.tone === "off"
            ? "bg-wash text-mute"
            : "bg-wash text-ink",
      )}
    >
      {Icon ? (
        <Icon className="size-3.5" aria-hidden />
      ) : (
        <span aria-hidden className="size-1.5 rounded-full bg-live" />
      )}
      {status.word}
    </span>
  )
}

export { Pill as AutoPill }

function Term({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 px-5 py-4 sm:grid-cols-[180px_1fr] sm:gap-4 sm:px-6">
      <p className="text-body-sm text-mute">{label}</p>
      <div className="min-w-0 text-[15px] text-pretty">{children}</div>
    </div>
  )
}

function Note({ note }: { note: Condition | { kind: "text"; text: string } }) {
  return note.kind === "condition" ? (
    <ConditionLine id={note.id} values={note.values} />
  ) : (
    <p role="status" className="text-body-sm">
      {note.text}
    </p>
  )
}

function RunRow({ r }: { r: AutoRunView }) {
  const href = useHref()
  const inner = (
    <>
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-wash">
        <CalendarClock className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">
          {/* Run now ran the next date early: the day it ran, then the date it stood for */}
          {r.trigger === "now"
            ? t("auto.run.nowFor", { ran: runDate(r.createdAt), date: runDate(r.slotAt) })
            : r.trigger === "retry"
              ? `${runDate(r.slotAt)} · ${t("auto.run.retry")}`
              : runDate(r.slotAt)}
        </span>
        <span className="block text-body-sm text-pretty text-mute">
          {r.state === "needs" || r.state === "failed"
            ? (tMaybe(`auto.needs.${r.condition ?? ""}`, r.values ?? {}) ??
              tMaybe(`condition.${r.condition ?? ""}`, r.values ?? {}) ??
              t("auto.run.failed"))
            : r.state === "queued"
              ? t("auto.run.queued")
              : r.state === "sending"
                ? t("auto.run.sending")
                : r.usd
                  ? usd(r.usd)
                  : ""}
        </span>
      </span>
      {r.status ? (
        <StatusPill status={r.status} className="shrink-0" />
      ) : (
        <span className="shrink-0 rounded-full bg-wash px-2.5 py-1 text-[12px] font-semibold text-mute">
          {r.state === "needs" ? t("auto.run.nothingMoved") : t(`auto.run.state.${r.state}`)}
        </span>
      )}
    </>
  )
  return (
    <li>
      {r.paymentId ? (
        <Link
          href={href(`/payments/${r.paymentId}`)}
          className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-paper sm:px-5"
        >
          {inner}
        </Link>
      ) : (
        <div className="flex items-center gap-3 px-4 py-3.5 sm:px-5">{inner}</div>
      )}
    </li>
  )
}
