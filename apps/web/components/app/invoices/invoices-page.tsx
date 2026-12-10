"use client"
import { useQuery } from "@tanstack/react-query"
import { INVOICE_TABS, type InvoiceListRow, type InvoicesTab } from "@uchi/api"
import { formatNaira, nairaAbout } from "@uchi/core"
import { t } from "@uchi/i18n"
import { FileText, Plus, ReceiptText, Sparkles } from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { useMe } from "@/components/app/providers"
import { ButtonLink } from "@/components/ui/button"
import { PageTitle, Panel, Skeleton } from "@/components/ui/panel"
import { useHref } from "@/lib/app/base"
import { api, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { usd, when } from "@/lib/app/format"
import { paperDate } from "./paper"
import { InvoicePill } from "./pill"

/**
 * Invoices (DESIGN.md § Invoices): what's owed on an ink card with Overdue and Paid this month beside it (each tile
 * selects its tab), the tabs with counts, and one row per invoice: the client, its number and where it stands, the
 * amount and its state. Empty, ghost rows under the first step.
 */
export function InvoicesPage({ tab: initial }: { tab: InvoicesTab }) {
  const me = useMe().data
  const href = useHref()
  const member = me?.signedIn === true
  const [tab, setTab] = useState<InvoicesTab>(initial)
  const pick = (next: InvoicesTab) => {
    setTab(next)
    const url = new URL(window.location.href)
    if (next === "all") url.searchParams.delete("tab")
    else url.searchParams.set("tab", next)
    window.history.replaceState(null, "", url)
  }
  const list = useQuery({
    queryKey: keys.invoices,
    queryFn: api.invoices,
    enabled: member,
    refetchInterval: 20_000,
  })
  const rate = useQuery({ queryKey: keys.rate, queryFn: api.rate, staleTime: 30_000 })
  const v = list.data
  const rows = (v?.rows ?? []).filter((r) => inTab(r, tab))
  const empty = v !== undefined && v.rows.length === 0

  return (
    <div data-wide className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageTitle title={t("invoices.title")} line={t("invoices.line")} />
        {member && !empty ? (
          <ButtonLink href={href("/invoices/new")}>
            <Plus className="size-4" aria-hidden />
            {t("invoices.new")}
          </ButtonLink>
        ) : null}
      </div>

      {!member ? (
        <Panel className="flex flex-col items-center gap-3 px-6 py-14 text-center">
          <span className="grid size-14 place-items-center rounded-full bg-ink text-on-ink">
            <FileText className="size-6" aria-hidden />
          </span>
          <p className="mt-2 font-display text-[22px] font-semibold tracking-[-0.03em]">
            {t("invoices.visitor.title")}
          </p>
          <p className="max-w-sm text-body-md text-mute">{t("invoices.empty.line")}</p>
          <ButtonLink
            href={`${href("/sign-in")}?next=${encodeURIComponent("/invoices")}`}
            className="mt-3"
          >
            {t("invoices.visitor.cta")}
          </ButtonLink>
        </Panel>
      ) : list.isPending ? (
        <>
          <div className="grid gap-3 sm:grid-cols-[1.4fr_1fr_1fr]">
            <Skeleton className="h-36 rounded-xl" />
            <Skeleton className="h-36 rounded-xl" />
            <Skeleton className="h-36 rounded-xl" />
          </div>
          <Panel aria-busy className="flex flex-col gap-4">
            {[0, 1, 2].map((i) => (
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
        </>
      ) : !v ? (
        <Panel className="text-body-md text-mute">{t("invoices.error")}</Panel>
      ) : empty ? (
        <Empty />
      ) : (
        <>
          {/* on a phone the ink card spans the row and the two tiles sit side by side, so the list starts sooner */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1.4fr_1fr_1fr]">
            <button
              type="button"
              onClick={() => pick("open")}
              aria-pressed={tab === "open"}
              className="relative col-span-2 flex flex-col overflow-hidden rounded-xl bg-ink p-6 text-left text-on-ink sm:col-span-1"
            >
              <span className="glow" />
              <span className="label relative text-on-ink/60">{t("invoices.owed")}</span>
              <span className="amount relative mt-3 font-display text-money-xl">
                {usd(v.owed.total)}
              </span>
              <span className="relative mt-2.5 text-body-sm text-on-ink/70">
                {t(v.owed.count === 1 ? "invoices.owed.one" : "invoices.owed.many", {
                  n: v.owed.count,
                })}
                {rate.data && v.owed.total !== "0"
                  ? ` · ${t("invoices.owed.naira", {
                      naira: formatNaira(
                        nairaAbout(BigInt(v.owed.total), {
                          scaled: BigInt(rate.data.scaled),
                          decimals: rate.data.decimals,
                        }),
                      ),
                    })}`
                  : ""}
              </span>
            </button>
            <Tile
              label={t("invoices.overdue")}
              money={usd(v.overdue.total)}
              line={t(v.overdue.count === 1 ? "invoices.count.one" : "invoices.count.many", {
                n: v.overdue.count,
              })}
              tone={v.overdue.count ? "warning" : undefined}
              on={tab === "overdue"}
              onClick={() => pick("overdue")}
            />
            <Tile
              label={t("invoices.paidMonth")}
              money={usd(v.paidThisMonth.total)}
              line={t(v.paidThisMonth.count === 1 ? "invoices.count.one" : "invoices.count.many", {
                n: v.paidThisMonth.count,
              })}
              tone={v.paidThisMonth.count ? "delivered" : undefined}
              on={tab === "paid"}
              onClick={() => pick("paid")}
            />
          </div>

          <div
            role="tablist"
            aria-label={t("invoices.title")}
            className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0"
          >
            {INVOICE_TABS.map((id) => (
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
                {t(`invoices.tab.${id}`)}
                <span
                  className={cn(
                    "amount rounded-full px-1.5 text-[12px]",
                    tab === id ? "bg-on-ink/20" : "bg-card",
                  )}
                >
                  {v.counts[id]}
                </span>
              </button>
            ))}
          </div>

          {rows.length ? (
            <Panel className="p-2 sm:p-2">
              <ul className="flex flex-col">
                {rows.map((r) => (
                  <Row key={r.id} r={r} />
                ))}
              </ul>
            </Panel>
          ) : (
            <Panel className="flex flex-col items-center gap-2 px-6 py-12 text-center">
              <p className="font-display text-[20px] font-semibold tracking-[-0.02em]">
                {t(`invoices.none.${tab}`)}
              </p>
            </Panel>
          )}
        </>
      )}
    </div>
  )
}

function inTab(r: InvoiceListRow, tab: InvoicesTab): boolean {
  switch (tab) {
    case "all":
      return true
    case "open":
      // as the count: overdue has its own tab
      return r.state === "open" || r.state === "paying"
    case "overdue":
      return r.state === "overdue"
    case "paid":
      return r.state === "paid"
    case "drafts":
      return r.state === "draft"
    case "cancelled":
      return r.state === "cancelled"
  }
}

function Tile({
  label,
  money,
  line,
  tone,
  on,
  onClick,
}: {
  label: string
  money: string
  line: string
  tone?: "warning" | "delivered" | undefined
  on: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        "flex min-w-0 flex-col rounded-xl border bg-card p-4 text-left transition-colors hover:bg-paper sm:p-6",
        on ? "border-ink ring-1 ring-ink" : "border-rule",
      )}
    >
      <span className="label text-mute">{label}</span>
      <span
        className={cn(
          "amount mt-3.5 font-display text-[26px] leading-none font-semibold tracking-[-0.045em] sm:text-[30px]",
          tone === "warning" && "text-warning",
          tone === "delivered" && "text-delivered",
        )}
      >
        {money}
      </span>
      <span className="mt-2 text-[12px] text-mute">{line}</span>
    </button>
  )
}

/** One invoice: who it's for, its number and where it stands, the amount and its state. */
function Row({ r }: { r: InvoiceListRow }) {
  const href = useHref()
  const draft = r.state === "draft"
  const to = draft ? `/invoices/new?draft=${r.id}` : `/invoices/${r.id}`
  const name = r.client || t("invoices.row.noClient")
  return (
    <li>
      <Link
        href={href(to)}
        className="flex items-start gap-3 rounded-lg px-3 py-3.5 transition-colors hover:bg-paper sm:items-center sm:gap-4 sm:px-4"
      >
        <span
          aria-hidden
          className={cn(
            "grid size-11 shrink-0 place-items-center rounded-full font-display text-[17px] font-semibold",
            draft ? "border-[1.5px] border-dashed border-input bg-card text-mute" : "bg-wash",
          )}
        >
          {draft && r.draftedBy ? <Sparkles className="size-4" /> : (name[0] ?? "?").toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          {/* on a phone the name may take two lines and the state and amount share the line under it */}
          <span className="line-clamp-2 block font-semibold break-words sm:truncate">{name}</span>
          <span className="block text-body-sm text-pretty text-mute sm:truncate">{rowLine(r)}</span>
          <span className="mt-1.5 flex items-center justify-between gap-3 sm:hidden">
            <InvoicePill state={r.state} />
            <span
              className={cn(
                "amount font-display text-[17px] font-semibold tracking-[-0.02em]",
                r.state === "cancelled" && "text-mute line-through",
              )}
            >
              {usd(r.amount)}
            </span>
          </span>
        </span>
        <span className="hidden shrink-0 flex-col items-end gap-1.5 sm:flex">
          <span
            className={cn(
              "amount font-display text-[17px] font-semibold tracking-[-0.02em]",
              r.state === "cancelled" && "text-mute line-through",
            )}
          >
            {usd(r.amount)}
          </span>
          <span className="hidden sm:block">
            <InvoicePill state={r.state} />
          </span>
        </span>
      </Link>
    </li>
  )
}

function rowLine(r: InvoiceListRow): string {
  const number = r.number ? t("invoice.paper.number", { number: r.number }) : null
  const due = r.due ? paperDate(r.due, { weekday: false, year: false }) : null
  let rest: string
  if (r.state === "draft")
    rest = r.draftedBy
      ? t("invoices.row.draftBy", { by: r.draftedBy })
      : t("invoices.row.draft", { at: when(r.createdAt) })
  else if (r.state === "paid" || r.state === "refunded")
    rest = r.paidAt ? t("invoices.row.paid", { at: when(r.paidAt) }) : t("invoice.state.paid")
  else if (r.state === "cancelled") rest = t("invoices.row.cancelled")
  else if (r.state === "overdue") rest = t("invoices.row.overdue", { due: due ?? "" })
  else
    rest = r.openedAt
      ? t("invoices.row.opened", { due: due ?? "", at: when(r.openedAt) })
      : t("invoices.row.due", { due: due ?? "" })
  return number ? `${number} · ${rest}` : rest
}

/** No invoices yet: three ghost rows under the first step, and the AI app's way in. */
function Empty() {
  const href = useHref()
  const ghosts = [
    { n: t("invoices.ghost.one"), line: "0001", s: t("invoices.ghost.oneLine") },
    { n: t("invoices.ghost.two"), line: "0002", s: t("invoices.ghost.twoLine") },
    { n: t("invoices.ghost.three"), line: "0003", s: t("invoices.ghost.threeLine") },
  ]
  return (
    <section className="relative min-h-[420px] overflow-hidden rounded-xl border border-rule bg-card p-2">
      <ul aria-hidden className="flex flex-col opacity-40 blur-[1.5px] select-none">
        {ghosts.map((g) => (
          <li key={g.line} className="flex items-center gap-3 px-3 py-3.5 sm:gap-4 sm:px-4">
            <span className="grid size-11 shrink-0 place-items-center rounded-full bg-wash font-display font-semibold">
              {g.n[0]}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{g.n}</span>
              <span className="block text-body-sm text-mute">
                {t("invoice.paper.number", { number: g.line })} · {g.s}
              </span>
            </span>
            <span className="amount font-display text-[17px] font-semibold">$000.00</span>
          </li>
        ))}
      </ul>
      <div className="absolute inset-0 grid place-items-center bg-gradient-to-b from-card/40 via-card/90 to-card p-6 text-center">
        <div className="flex max-w-[380px] flex-col items-center">
          <span className="grid size-14 place-items-center rounded-full bg-ink text-on-ink">
            <ReceiptText className="size-6" aria-hidden />
          </span>
          <p className="mt-4 font-display text-section-title">{t("invoices.empty.title")}</p>
          <p className="mt-2 text-body-sm text-body">{t("invoices.empty.line")}</p>
          <ButtonLink href={href("/invoices/new")} className="mt-5">
            <Plus className="size-4" aria-hidden />
            {t("invoices.empty.cta")}
          </ButtonLink>
          <p className="mt-3 text-[12px] text-mute">{t("invoices.empty.ai")}</p>
        </div>
      </div>
    </section>
  )
}
