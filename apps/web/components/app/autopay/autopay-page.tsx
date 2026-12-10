"use client"
import { useQuery } from "@tanstack/react-query"
import type { AgentGrantView, AutoTopupView } from "@uchi/api"
import { MCP_ENDPOINT, MCP_ORIGIN, NO_SCHEDULE_KINDS } from "@uchi/config"
import { t, tMaybe } from "@uchi/i18n"
import {
  ArrowUpRight,
  CalendarCheck,
  CalendarClock,
  ChevronRight,
  CircleStop,
  Eye,
  Unplug,
} from "lucide-react"
import Link from "next/link"
import { useEffect, useRef, useState } from "react"
import { AppMark } from "@/components/app/connect/connect-page"
import { useMe } from "@/components/app/providers"
import { Last4 } from "@/components/ui/bill-line"
import { BillerLogo, billerName } from "@/components/ui/biller"
import { Button, ButtonLink } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy"
import { Label, Panel, Skeleton } from "@/components/ui/panel"
import { Sheet } from "@/components/ui/sheet"
import { allowanceSentence, termsOf } from "@/lib/app/allowance"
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
import { api, keys, type SavedBill } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { usd } from "@/lib/app/format"
import { AutoPill } from "./auto-page"
import { AutoSetup, type SetupBill } from "./auto-setup"

/**
 * Autopay (`/autopay`): what pays without you pressing Pay. **AI apps**, each with what its allowance lets it pay and
 * what's left; **Auto top-ups**, each bill on its schedule (acceptance/S06.md D-S06-6), and Turn on auto top-up.
 */
export function AutopayPage({
  tab: initial,
  startBill,
}: {
  tab: "ai" | "auto"
  startBill: string | null
}) {
  const me = useMe().data
  const member = me?.signedIn === true
  const [tab, setTab] = useState<"ai" | "auto">(initial)
  const autos = useQuery({
    queryKey: keys.autos,
    queryFn: api.autos,
    enabled: member,
    refetchInterval: 15_000,
  })
  const pick = (next: "ai" | "auto") => {
    setTab(next)
    const url = new URL(window.location.href)
    if (next === "auto") url.searchParams.set("tab", "auto")
    else url.searchParams.delete("tab")
    window.history.replaceState(null, "", url)
  }
  const q = useQuery({
    queryKey: keys.allowances,
    queryFn: api.allowances,
    enabled: member,
    refetchInterval: (query) =>
      query.state.data?.grants.some(
        (g) => g.allowance?.state === "stopping" || g.allowance?.state === "signing",
      )
        ? 3_000
        : 30_000,
  })
  const grants = q.data?.grants ?? []
  const connected = grants.filter((g) => !g.revokedAt)
  const disconnected = grants.filter((g) => g.revokedAt)
  return (
    <div className="flex w-full flex-col gap-6">
      <div>
        <h1 className="font-display text-page-title">{t("autopay.title")}</h1>
        <p className="mt-1.5 max-w-xl text-body-md text-mute">{t("autopay.line")}</p>
      </div>
      <div role="tablist" aria-label={t("autopay.title")} className="flex gap-2">
        {(
          [
            // each tab counts the rows it lists, as Activity's do (the live ones lead each list)
            ["ai", t("autopay.tab.ai"), q.data?.grants.length ?? 0],
            ["auto", t("autopay.tab.topups"), autos.data?.autoTopups.length ?? 0],
          ] as const
        ).map(([id, label, n]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => pick(id)}
            className={cn(
              "inline-flex h-10 shrink-0 items-center gap-2 rounded-full px-4 text-[14px] font-semibold whitespace-nowrap transition-colors",
              tab === id ? "bg-ink text-on-ink" : "bg-wash text-ink hover:bg-rule",
            )}
          >
            {label}
            {n > 0 ? (
              <span
                className={cn(
                  "rounded-full px-1.5 text-[12px]",
                  tab === id ? "bg-on-ink/20" : "bg-card",
                )}
              >
                {n}
              </span>
            ) : null}
          </button>
        ))}
      </div>
      {tab === "auto" ? (
        <AutoList
          autos={autos.data?.autoTopups}
          pending={member && autos.isPending}
          startBill={startBill}
        />
      ) : member && q.isPending ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : grants.length === 0 ? (
        <Empty />
      ) : (
        <>
          {connected.length > 0 ? (
            <ul className="flex flex-col gap-3">
              {connected.map((g) => (
                <GrantRow key={g.id} g={g} />
              ))}
            </ul>
          ) : null}
          {/* apps that were disconnected keep their page (what they paid, what was refused), below the rest */}
          {disconnected.length > 0 ? (
            <section className="flex flex-col gap-3">
              <Label className="px-1 text-mute">{t("autopay.ai.disconnectedList")}</Label>
              <ul className="flex flex-col gap-3">
                {disconnected.map((g) => (
                  <GrantRow key={g.id} g={g} />
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
      {tab === "ai" && grants.length > 0 ? <Address /> : null}
    </div>
  )
}

/** Auto top-ups: live ones first, then those that stopped or ended; Turn on picks a saved bill. */
function AutoList({
  autos,
  pending,
  startBill,
}: {
  autos: AutoTopupView[] | undefined
  pending: boolean
  startBill: string | null
}) {
  const me = useMe().data
  const href = useHref()
  const [picking, setPicking] = useState(false)
  const [bill, setBill] = useState<SetupBill | null>(null)
  const bills = useQuery({
    queryKey: keys.savedBills,
    queryFn: api.savedBills,
    enabled: me?.signedIn === true,
  })
  // a saved bill's "Turn on" or a delivered payment's "Do this every month?" lands here with ?bill=
  const started = useRef(false)
  useEffect(() => {
    if (started.current || !startBill || !bills.data) return
    const b = bills.data.bills.find((x) => x.id === startBill)
    if (!b) return
    started.current = true
    setBill(setupOf(b))
  }, [startBill, bills.data])
  if (pending) return <Skeleton className="h-40 w-full rounded-xl" />
  const list = autos ?? []
  const live = list.filter(autoLive)
  const done = list.filter((a) => !autoLive(a))
  const can = (bills.data?.bills ?? []).filter(
    (b) => !NO_SCHEDULE_KINDS.includes(b.kind) && !b.badges?.autoTopupId,
  )
  return (
    <div className="flex flex-col gap-4">
      {list.length === 0 ? (
        <section className="flex flex-col gap-3 rounded-xl bg-ink p-6 text-on-ink sm:p-8">
          <span className="grid size-12 place-items-center rounded-full bg-on-ink text-ink">
            <CalendarClock className="size-6" aria-hidden />
          </span>
          <h2 className="font-display text-section-title">{t("autopay.auto.empty.title")}</h2>
          <p className="max-w-xl text-body-md text-on-ink/75 text-pretty">
            {t("autopay.auto.empty.body")}
          </p>
          {me?.signedIn ? (
            <Button variant="onInk" className="mt-2 w-fit" onClick={() => setPicking(true)}>
              {t("autopay.auto.turnOn")}
            </Button>
          ) : (
            <ButtonLink
              variant="onInk"
              className="mt-2 w-fit"
              href={href("/sign-in?next=/autopay?tab=auto")}
            >
              {t("app.account.signIn")}
            </ButtonLink>
          )}
        </section>
      ) : (
        <>
          <div className="flex items-center justify-between gap-3">
            <p className="px-1 text-body-sm text-mute">{t("autopay.auto.line")}</p>
            <Button size="sm" onClick={() => setPicking(true)}>
              {t("autopay.auto.turnOnShort")}
            </Button>
          </div>
          {live.length ? (
            <ul className="flex flex-col gap-3">
              {live.map((a) => (
                <AutoRow key={a.id} a={a} />
              ))}
            </ul>
          ) : null}
          {done.length ? (
            <section className="flex flex-col gap-3">
              <Label className="px-1 text-mute">{t("autopay.auto.endedList")}</Label>
              <ul className="flex flex-col gap-3">
                {done.map((a) => (
                  <AutoRow key={a.id} a={a} />
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
      <Sheet open={picking} onClose={() => setPicking(false)} title={t("autopay.auto.pick")}>
        {can.length ? (
          <ul className="flex flex-col gap-2">
            {can.map((b) => (
              <li key={b.id}>
                <button
                  type="button"
                  onClick={() => {
                    setPicking(false)
                    setBill(setupOf(b))
                  }}
                  className="flex w-full items-center gap-3 rounded-lg border border-rule bg-card p-3 text-left transition-colors hover:bg-paper"
                >
                  <BillerLogo serviceId={b.serviceId} kind={b.kind} tile size="size-11" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{b.label}</span>
                    <span className="block truncate text-body-sm text-mute">
                      {billerName(b.serviceId)} · <Last4 n={b.number.slice(-4)} />
                    </span>
                  </span>
                  <ChevronRight className="size-5 shrink-0 text-mute" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-body-md text-pretty">{t("autopay.auto.noBills")}</p>
            <ButtonLink href={href("/pay")} className="w-fit">
              {t("bills.emptyFix")}
            </ButtonLink>
          </div>
        )}
      </Sheet>
      {bill ? <AutoSetup open={!!bill} onClose={() => setBill(null)} bill={bill} /> : null}
    </div>
  )
}

const setupOf = (b: SavedBill): SetupBill => ({
  id: b.id,
  label: b.label,
  kind: b.kind,
  serviceId: b.serviceId,
  last4: b.number.slice(-4),
  verifiedName: b.verifiedName,
})

function AutoRow({ a }: { a: AutoTopupView }) {
  const href = useHref()
  const status = autoStatus(a)
  const live = autoLive(a)
  const spent = a.spent !== null ? BigInt(a.spent) : null
  const cap = BigInt(a.ceiling)
  const meta = live
    ? a.needs
      ? (tMaybe(`auto.needs.${a.needs.id}`, a.needs.values) ??
        tMaybe(`condition.${a.needs.id}`, a.needs.values) ??
        "")
      : a.runningPaymentId
        ? t("auto.running", { state: runningWord(a) })
        : a.skippedRunAt
          ? t("auto.skipped", { date: runDate(a.skippedRunAt) })
          : a.nextRunAt && a.state === "active"
            ? t("autopay.auto.next", { date: runDate(a.nextRunAt) })
            : a.state === "paused"
              ? t("auto.paused.you")
              : ""
    : a.state === "stopped"
      ? t("auto.stopped.you", { date: shortDate(a.stoppedAt ?? a.endsAt) })
      : t("auto.ended", { date: shortDate(a.endedAt ?? a.endsAt) })
  return (
    <li>
      <Link
        href={href(`/autopay/${a.id}`)}
        className="flex items-center gap-4 rounded-xl border border-rule bg-card p-4 transition-colors hover:bg-paper sm:p-5"
      >
        <BillerLogo serviceId={a.bill.serviceId} kind={a.bill.kind} tile size="size-12" />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 truncate text-[16px] font-semibold">{a.bill.label}</span>
            <AutoPill status={status} />
          </span>
          <span className="mt-0.5 block text-body-sm text-pretty text-mute">
            {runAmount(a)} · {scheduleWords(a.schedule)}
          </span>
          {spent !== null && live && cap > 0n ? (
            <span className="mt-2 flex max-w-sm items-center gap-3">
              <span aria-hidden className="h-1.5 flex-1 overflow-hidden rounded-full bg-wash">
                <span
                  className="block h-full rounded-full bg-ink"
                  style={{ width: `${Math.min(100, Number((spent * 100n) / cap))}%` }}
                />
              </span>
              <span className="shrink-0 text-body-sm font-medium">
                {t("autopay.ai.used", { spent: usd(spent), cap: usd(cap) })}
              </span>
            </span>
          ) : null}
          {meta ? (
            <span className="mt-1 block text-[13px] text-pretty text-mute">{meta}</span>
          ) : null}
        </span>
        <ChevronRight className="size-5 shrink-0 text-mute" aria-hidden />
      </Link>
    </li>
  )
}

function GrantRow({ g }: { g: AgentGrantView }) {
  const href = useHref()
  const a = g.allowance
  const live = a?.state === "active"
  // a word and an icon, as every status (green stays for delivered and money in)
  const status: { word: string; on?: boolean; Icon?: typeof Eye } = g.revokedAt
    ? { word: t("autopay.ai.disconnected", { date: shortDate(g.revokedAt) }), Icon: Unplug }
    : a?.state === "active"
      ? { word: t("allowance.state.active"), on: true, Icon: CalendarCheck }
      : a?.state === "stopping"
        ? { word: t("allowance.state.stopping") }
        : a?.state === "stopped"
          ? { word: t("allowance.state.stopped"), Icon: CircleStop }
          : { word: t("autopay.ai.pill.readOnly"), Icon: Eye }
  // one line saying what this connection may do now, in the allowance page's own words
  const line = g.revokedAt
    ? null
    : live && a
      ? allowanceSentence(g.appName, termsOf(a))
      : a?.state === "stopped" && a.stoppedBy
        ? t(`allowance.stoppedBy.${a.stoppedBy}`, { date: shortDate(a.stoppedAt ?? a.endsAt) })
        : a
          ? null
          : t("connect.readOnly.body", { app: g.appName })
  const spent = a && a.spent !== null && !g.revokedAt ? BigInt(a.spent) : null
  const cap = a ? BigInt(a.cap) : 0n
  // the pill already says when it was disconnected; this line says when it came and when it last acted
  const meta = [
    t("allowance.connected", { date: shortDate(g.createdAt) }),
    g.lastUsedAt
      ? t("autopay.ai.lastUsed", { date: shortDate(g.lastUsedAt) })
      : t("autopay.ai.never"),
    a?.cardId && !g.revokedAt ? t("autopay.ai.withCard") : null,
  ]
    .filter(Boolean)
    .join(" · ")
  return (
    <li>
      <Link
        href={href(`/autopay/${g.id}`)}
        className="flex items-center gap-4 rounded-xl border border-rule bg-card p-4 transition-colors hover:bg-paper sm:p-5"
      >
        <AppMark app={g} size="size-12" />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 truncate text-[16px] font-semibold">{g.appName}</span>
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px] font-semibold whitespace-nowrap",
                status.on ? "bg-wash text-ink" : "bg-wash text-mute",
              )}
            >
              {status.Icon ? (
                <status.Icon className="size-3.5" aria-hidden />
              ) : (
                <span aria-hidden className="size-1.5 rounded-full bg-live" />
              )}
              {status.word}
            </span>
          </span>
          {line ? (
            <span className="mt-0.5 block text-body-sm text-pretty text-mute">{line}</span>
          ) : null}
          {spent !== null && cap > 0n ? (
            <span className="mt-2 flex max-w-sm items-center gap-3">
              {live ? (
                <span aria-hidden className="h-1.5 flex-1 overflow-hidden rounded-full bg-wash">
                  <span
                    className="block h-full rounded-full bg-ink"
                    style={{ width: `${Math.min(100, Number((spent * 100n) / cap))}%` }}
                  />
                </span>
              ) : null}
              <span className="shrink-0 text-body-sm font-medium">
                {t("autopay.ai.used", { spent: usd(spent), cap: usd(cap) })}
              </span>
            </span>
          ) : null}
          <span className="mt-1 block text-[13px] text-mute">{meta}</span>
        </span>
        <ChevronRight className="size-5 shrink-0 text-mute" aria-hidden />
      </Link>
    </li>
  )
}

function Address({ className }: { className?: string }) {
  return (
    <Panel className={cn("flex flex-col gap-3", className)}>
      <Label>{t("autopay.ai.address")}</Label>
      <div className="flex flex-wrap items-center gap-3">
        <code className="min-w-0 rounded-md bg-paper px-3 py-2 font-mono text-[13px] break-all sm:text-[14px]">
          {MCP_ENDPOINT}
        </code>
        <CopyButton text={MCP_ENDPOINT} />
      </div>
      <a
        href={MCP_ORIGIN}
        target="_blank"
        rel="noopener"
        className="inline-flex w-fit items-center gap-1 text-body-sm font-semibold underline-offset-4 hover:underline"
      >
        {t("autopay.ai.empty.cta")}
        <ArrowUpRight className="size-4" aria-hidden />
      </a>
    </Panel>
  )
}

function Empty() {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="flex flex-col gap-3 rounded-xl bg-ink p-6 text-on-ink sm:p-8">
        <div className="flex gap-2">
          <img src="/logos/claude.svg" alt="" className="size-10 rounded-xl bg-on-ink p-2" />
          <img src="/logos/chatgpt.svg" alt="" className="size-10 rounded-xl bg-on-ink p-2" />
        </div>
        <h2 className="font-display text-section-title">{t("autopay.ai.empty.title")}</h2>
        <p className="text-body-md text-on-ink/75 text-pretty">{t("autopay.ai.empty.body")}</p>
      </section>
      <Address />
    </div>
  )
}
