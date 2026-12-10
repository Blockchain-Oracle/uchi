"use client"
import { useInfiniteQuery } from "@tanstack/react-query"
import {
  ACTIVITY_TABS,
  ACTIVITY_WHO,
  type ActivityItem,
  type ActivityQueryInput,
  type ActivityTab,
  type MoneyInView,
} from "@uchi/api"
import { AEVUM_EXPLORER_URL, BILL_KINDS } from "@uchi/config"
import { localeTag, t } from "@uchi/i18n"
import {
  ArrowDownLeft,
  ArrowUpRight,
  Download,
  FileText,
  History,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { PurchaseRow } from "@/components/app/card/purchase-row"
import { PaymentRow } from "@/components/app/payment-row"
import { useMe } from "@/components/app/providers"
import { RefusalRow } from "@/components/app/refusal-row"
import { SendRow } from "@/components/app/send-row"
import { Button, ButtonLink } from "@/components/ui/button"
import { field } from "@/components/ui/field"
import { PageTitle, Panel, Skeleton } from "@/components/ui/panel"
import { useHref } from "@/lib/app/base"
import { activityParams, api, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { shortAddress, usd, when } from "@/lib/app/format"

type Filter = Omit<ActivityQueryInput, "cursor">

/**
 * Activity in full (acceptance/S06.md D-S06-8): every payment, card purchase, send, money in and refusal of this
 * account in one list, filtered on the server. Tabs carry counts that equal their rows; search finds a number by any
 * of its digits or a bill by its label; the filters narrow by kind, who paid and dates; pages of 30 load on demand;
 * Export CSV uses the very same filter.
 */
export function ActivityPage({ tab: initial = "all" }: { tab?: ActivityTab }) {
  const me = useMe().data
  const href = useHref()
  const member = me?.signedIn === true
  const [tab, setTab] = useState<ActivityTab>(initial)
  // the tab lives in the address too, so a reload, a shared link or Back keeps it
  const pick = (next: ActivityTab) => {
    setTab(next)
    const url = new URL(window.location.href)
    if (next === "all") url.searchParams.delete("tab")
    else url.searchParams.set("tab", next)
    window.history.replaceState(null, "", url)
  }
  // opened on a tab (a notice's link): on a phone the row scrolls sideways, so bring that tab into view
  const tabs = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (initial === "all" || !member) return
    tabs.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "center" })
  }, [initial, member])
  const [typed, setTyped] = useState("")
  const [q, setQ] = useState("")
  const [kind, setKind] = useState("")
  const [who, setWho] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [filters, setFilters] = useState(false)

  // search waits for a pause in typing
  useEffect(() => {
    const id = setTimeout(() => setQ(typed.trim()), 300)
    return () => clearTimeout(id)
  }, [typed])

  const filter: Filter = {
    tab,
    ...(q ? { q } : {}),
    ...(kind ? { kind } : {}),
    ...(who ? { who: who as Filter["who"] } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  }
  const list = useInfiniteQuery({
    queryKey: keys.activity(filter),
    queryFn: ({ pageParam }) =>
      api.activity({ ...filter, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: "" as string,
    getNextPageParam: (last) => last.next ?? undefined,
    enabled: member,
    refetchInterval: 30_000,
  })
  const items = list.data?.pages.flatMap((p) => p.items) ?? []
  const counts = list.data?.pages[0]?.counts
  const narrowed = !!(q || kind || who || from || to)
  const clear = () => {
    setTyped("")
    setQ("")
    setKind("")
    setWho("")
    setFrom("")
    setTo("")
  }

  return (
    <div data-wide className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageTitle title={t("activity.title")} line={t("activity.line")} />
        {member ? (
          <div className="flex flex-wrap items-center gap-2">
            <Statement />
            <a
              href={`/api/activity/csv?${activityParams(filter)}`}
              download
              className="inline-flex h-10 items-center gap-2 rounded-full border border-rule bg-card px-4 text-[14px] font-semibold hover:bg-paper"
            >
              <Download className="size-4" aria-hidden />
              {t("activity.csv")}
            </a>
          </div>
        ) : null}
      </div>

      {member ? (
        <>
          {/* tabs scroll sideways on a phone, each with its count */}
          <div
            ref={tabs}
            role="tablist"
            aria-label={t("activity.title")}
            className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0"
          >
            {ACTIVITY_TABS.map((id) => (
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
                {t(`activity.tab.${id}`)}
                {counts ? (
                  <span
                    className={cn(
                      "amount rounded-full px-1.5 text-[12px]",
                      tab === id ? "bg-on-ink/20" : "bg-card",
                    )}
                  >
                    {counts[id]}
                  </span>
                ) : null}
              </button>
            ))}
          </div>

          <div className="flex gap-2">
            <label className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-full border border-input bg-card px-4 focus-within:border-ink focus-within:ring-3 focus-within:ring-ink/15">
              <Search className="size-4 shrink-0 text-mute" aria-hidden />
              <span className="sr-only">{t("activity.search")}</span>
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder={t("activity.searchHint")}
                className="h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-mute/80"
              />
              {typed ? (
                <button
                  type="button"
                  onClick={() => setTyped("")}
                  aria-label={t("activity.clearSearch")}
                  className="grid size-7 place-items-center rounded-full hover:bg-wash"
                >
                  <X className="size-4" aria-hidden />
                </button>
              ) : null}
            </label>
            <button
              type="button"
              onClick={() => setFilters((f) => !f)}
              aria-expanded={filters}
              className={cn(
                "inline-flex h-12 shrink-0 items-center gap-2 rounded-full px-4 text-[14px] font-semibold transition-colors",
                filters || kind || who || from || to
                  ? "bg-ink text-on-ink"
                  : "bg-wash hover:bg-rule",
              )}
            >
              <SlidersHorizontal className="size-4" aria-hidden />
              <span className="max-[379px]:sr-only">{t("activity.filters")}</span>
            </button>
          </div>

          {filters ? (
            <Panel className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="flex flex-col gap-1.5 text-body-sm font-semibold">
                {t("activity.filter.kind")}
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value)}
                  className={cn(field, "h-11")}
                >
                  <option value="">{t("activity.filter.any")}</option>
                  {BILL_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(`kind.${k}`)}
                    </option>
                  ))}
                  <option value="card">{t("activity.filter.card")}</option>
                  <option value="send">{t("activity.filter.send")}</option>
                  <option value="in">{t("activity.filter.in")}</option>
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-body-sm font-semibold">
                {t("activity.filter.who")}
                <select
                  value={who}
                  onChange={(e) => setWho(e.target.value)}
                  className={cn(field, "h-11")}
                >
                  <option value="">{t("activity.filter.anyone")}</option>
                  {ACTIVITY_WHO.map((w) => (
                    <option key={w} value={w}>
                      {t(`activity.who.${w}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-body-sm font-semibold">
                {t("activity.filter.from")}
                <input
                  type="date"
                  value={from}
                  max={to || undefined}
                  onChange={(e) => setFrom(e.target.value)}
                  className={cn(field, "h-11")}
                />
              </label>
              <label className="flex flex-col gap-1.5 text-body-sm font-semibold">
                {t("activity.filter.to")}
                <input
                  type="date"
                  value={to}
                  min={from || undefined}
                  onChange={(e) => setTo(e.target.value)}
                  className={cn(field, "h-11")}
                />
              </label>
            </Panel>
          ) : null}
        </>
      ) : null}

      {!member ? (
        <Panel className="flex flex-col items-center gap-3 px-6 py-14 text-center">
          <span className="grid size-14 place-items-center rounded-full bg-ink text-on-ink">
            <History className="size-6" aria-hidden />
          </span>
          <p className="mt-2 font-display text-[22px] font-semibold tracking-[-0.03em]">
            {t("activity.empty")}
          </p>
          <p className="max-w-sm text-body-md text-mute">{t("activity.emptyLine")}</p>
          <ButtonLink href={href("/pay")} className="mt-3">
            {t("bills.emptyFix")}
          </ButtonLink>
        </Panel>
      ) : list.isPending ? (
        <Panel aria-busy className="flex flex-col gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="size-11 rounded-full" />
              <div className="flex-1">
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="mt-2 h-3.5 w-1/2" />
              </div>
              <Skeleton className="h-6 w-20 rounded-full" />
            </div>
          ))}
        </Panel>
      ) : items.length === 0 ? (
        <Panel className="flex flex-col items-center gap-3 px-6 py-12 text-center">
          <p className="font-display text-[20px] font-semibold tracking-[-0.02em]">
            {narrowed || tab !== "all" ? t("activity.none") : t("activity.empty")}
          </p>
          <p className="max-w-sm text-body-md text-mute">
            {narrowed ? t("activity.noneLine") : t("activity.emptyLine")}
          </p>
          {narrowed ? (
            <Button variant="secondary" onClick={clear}>
              {t("activity.clear")}
            </Button>
          ) : null}
        </Panel>
      ) : (
        <>
          <Panel className="p-2 sm:p-2">
            <ul className="flex flex-col">
              {items.map((it) => (
                <Row key={it.key} it={it} />
              ))}
            </ul>
          </Panel>
          {list.hasNextPage ? (
            <Button
              variant="secondary"
              className="self-center"
              busy={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {t("activity.loadMore")}
            </Button>
          ) : items.length > 10 ? (
            <p className="text-center text-body-sm text-mute">{t("activity.end")}</p>
          ) : null}
        </>
      )}
    </div>
  )
}

function Row({ it }: { it: ActivityItem }) {
  switch (it.source) {
    case "payment":
      return <PaymentRow p={it.payment} />
    case "purchase":
      return <PurchaseRow p={it.purchase} />
    case "send":
      return <SendRow s={it.send} />
    case "in":
      return <MoneyInRow m={it.in} />
    case "refusal":
      return <RefusalRow r={it.refusal} />
  }
}

/** Dollars that arrived at the address: from whom, how much, and the transfer on Aevum. */
/** The month's statement as PDF (A25): this month and the five before it, in Lagos time. */
function Statement() {
  const months = Array.from({ length: 6 }, (_, i) => {
    const now = new Date(Date.now() + 3_600_000)
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))
    return {
      id: d.toISOString().slice(0, 7),
      name: new Intl.DateTimeFormat(localeTag(), {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(d),
    }
  })
  const [month, setMonth] = useState(months[0]?.id ?? "")
  return (
    <span className="inline-flex h-10 items-center overflow-hidden rounded-full border border-rule bg-card text-[14px] font-semibold">
      <label className="sr-only" htmlFor="statement-month">
        {t("activity.statement.month")}
      </label>
      <select
        id="statement-month"
        value={month}
        onChange={(e) => setMonth(e.target.value)}
        className="h-full bg-transparent pr-1 pl-4 outline-none"
      >
        {months.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
      <a
        href={`/api/statement/${month}/pdf`}
        className="inline-flex h-full items-center gap-2 border-l border-rule px-4 hover:bg-paper"
      >
        <FileText className="size-4" aria-hidden />
        {t("activity.statement")}
      </a>
    </span>
  )
}

export function MoneyInRow({ m }: { m: MoneyInView }) {
  return (
    <li>
      <a
        href={`${AEVUM_EXPLORER_URL}/tx/${m.tx}`}
        target="_blank"
        rel="noopener"
        className="flex items-center gap-3 rounded-lg px-4 py-3.5 transition-colors hover:bg-paper sm:gap-4 sm:px-5"
      >
        <span
          aria-hidden
          className="grid size-11 shrink-0 place-items-center rounded-full bg-delivered-surface text-delivered"
        >
          <ArrowDownLeft className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">
            {m.invoice
              ? t(
                  m.invoice.kind === "given-back"
                    ? "activity.in.invoiceBack"
                    : "activity.in.invoice",
                  {
                    number: m.invoice.number,
                    name: m.invoice.name,
                  },
                )
              : t("activity.in.title")}
          </span>
          <span className="block text-body-sm text-pretty text-mute sm:truncate">
            {m.invoice ? `${t("activity.in.title")} · ` : null}
            {t("activity.in.fromLabel")}{" "}
            <span className="digits whitespace-nowrap">{shortAddress(m.from)}</span> ·{" "}
            <span className="whitespace-nowrap">{when(m.createdAt)}</span>
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="amount font-display text-[17px] font-semibold tracking-[-0.02em] text-delivered">
            +{usd(m.usd)}
          </span>
          {/* phones: the whole row is the way to Aevum, as a send's row */}
          <span className="inline-flex items-center gap-1 text-body-sm text-mute">
            {/* phones keep the arrow (the row opens Aevum) and give the words to screen readers */}
            <span className="max-sm:sr-only">{t("activity.send.onAevum")}</span>
            <ArrowUpRight className="size-3.5" aria-hidden />
          </span>
        </span>
      </a>
    </li>
  )
}
