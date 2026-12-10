import type { InvoiceStateId, InvoicePaper as Paper } from "@uchi/api"
import { AEVUM_EXPLORER_URL } from "@uchi/config"
import { localeTag, t } from "@uchi/i18n"
import { ArrowUpRight } from "lucide-react"
import type { ReactNode } from "react"
import { cn } from "@/lib/app/cn"
import { shortAddress, usd } from "@/lib/app/format"
import { InvoicePill } from "./pill"

/** "Thu 24 Dec 2026" from a Lagos date (YYYY-MM-DD). */
export function paperDate(ymd: string, opts: { weekday?: boolean; year?: boolean } = {}): string {
  const d = new Date(`${ymd}T12:00:00Z`)
  if (Number.isNaN(d.getTime())) return ymd
  return new Intl.DateTimeFormat(localeTag(), {
    ...(opts.weekday === false ? {} : { weekday: "short" }),
    day: "numeric",
    month: "short",
    ...(opts.year === false ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(d)
}

/**
 * The invoice paper (DESIGN.md § Invoices): one component for `/i`, the sender's page, the live preview and the
 * print page. The head (number, state, the amount, due and issued), the receipt's tear, who it's to and the dates in
 * three columns, the lines (folding to "1 × $400.00" on a phone), the totals, and the foot band with the note and
 * where the money goes. Dollars only: the naira estimate is the sender's, outside the paper.
 */
export function InvoicePaper({
  paper,
  state,
  paid,
  className,
  compact = false,
  print = false,
}: {
  paper: Paper
  state: InvoiceStateId | "broken"
  /** The PDF: nothing on it moves (see InvoicePill). */
  print?: boolean
  /** A paid paper is also the receipt: "Paid $480.00 · 10 Dec · 0x12a4…9fab" and Balance due $0.00. */
  paid?: { at: string; payer: string; tx?: string | null } | null
  className?: string
  /** The live preview's narrower column: the lines fold as on a phone. */
  compact?: boolean
}) {
  const number = paper.number ?? t("invoice.paper.unnumbered")
  const first = paper.from.name.trim().split(/\s+/)[0] ?? paper.from.name
  return (
    <article
      className={cn(
        "@container relative overflow-hidden rounded-[30px] border border-rule bg-card",
        className,
      )}
    >
      <div className="px-5 pt-5 pb-4 @[480px]:px-8 @[480px]:pt-7">
        <div className="flex items-center justify-between gap-3">
          <span className="label text-mute">{t("invoice.paper.number", { number })}</span>
          <InvoicePill state={state} print={print} />
        </div>
        <p className="amount mt-5 font-display text-[44px] leading-none font-semibold tracking-[-0.055em] @[480px]:text-[56px]">
          {usd(paper.total)}
        </p>
        <p className="mt-2 text-body-sm text-mute">
          {paper.issued
            ? t("invoice.paper.dueIssued", {
                due: paperDate(paper.due),
                issued: paperDate(paper.issued, { year: false }),
              })
            : t("invoice.paper.due", { due: paperDate(paper.due) })}
        </p>
      </div>

      <Tear />

      <dl className="grid grid-cols-2 gap-4 px-5 pt-1 pb-2 @[560px]:grid-cols-[1.3fr_1.3fr_1fr_1fr] @[480px]:px-8">
        {/* who it's from: part of the signed snapshot, so the PDF names its sender too (D-S06b-3) */}
        <div className="min-w-0">
          <dt className="label text-mute">{t("invoice.paper.from")}</dt>
          <dd className="mt-1.5 text-body-sm">
            <span className="block font-semibold break-words">{paper.from.name || "—"}</span>
            {paper.from.business ? (
              <span className="block break-words text-mute">{paper.from.business}</span>
            ) : null}
            {paper.from.address ? (
              <span className="block break-words whitespace-pre-line text-mute">
                {paper.from.address}
              </span>
            ) : null}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="label text-mute">{t("invoice.paper.billTo")}</dt>
          <dd className="mt-1.5 text-body-sm">
            <span className="block font-semibold break-words">{paper.to.name || "—"}</span>
            {paper.to.address ? (
              <span className="block break-words whitespace-pre-line text-mute">
                {paper.to.address}
              </span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="label text-mute">{t("invoice.paper.issued")}</dt>
          <dd className="digits mt-1.5 text-body-sm">
            {paper.issued
              ? paperDate(paper.issued, { weekday: false })
              : t("invoice.paper.onSigning")}
          </dd>
        </div>
        <div>
          <dt className="label text-mute">{t("invoice.paper.dueLabel")}</dt>
          <dd className="digits mt-1.5 text-body-sm">{paperDate(paper.due, { weekday: false })}</dd>
        </div>
      </dl>

      <div className="px-5 pt-3 pb-1 @[480px]:px-8">
        <div
          className={cn(
            "label hidden grid-cols-[1fr_48px_96px_104px] gap-3 border-b border-rule py-2.5 text-mute",
            !compact && "@[560px]:grid",
          )}
        >
          <span>{t("invoice.paper.description")}</span>
          <span className="text-right">{t("invoice.paper.qty")}</span>
          <span className="text-right">{t("invoice.paper.price")}</span>
          <span className="text-right">{t("invoice.paper.amount")}</span>
        </div>
        <ul>
          {paper.lines.map((l, i) => (
            <li
              // a line has no id of its own; its place on the paper is its identity
              key={`${i}-${l.description}`}
              className={cn(
                "grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 border-b border-muted py-3.5 text-[15px] last:border-b-0",
                !compact && "@[560px]:grid-cols-[1fr_48px_96px_104px] @[560px]:items-baseline",
              )}
            >
              <span className="min-w-0 break-words">{l.description || "—"}</span>
              <span
                className={cn("amount hidden text-right text-mute", !compact && "@[560px]:block")}
              >
                {l.quantity}
              </span>
              <span
                className={cn("amount hidden text-right text-mute", !compact && "@[560px]:block")}
              >
                {usd(l.unitPrice)}
              </span>
              <span
                className={cn(
                  "amount col-start-2 row-start-1 text-right font-semibold",
                  !compact && "@[560px]:col-start-auto @[560px]:row-start-auto",
                )}
              >
                {usd(l.amount)}
              </span>
              <span
                className={cn(
                  "amount col-start-1 row-start-2 text-[13px] text-mute",
                  !compact && "@[560px]:hidden",
                )}
              >
                {t("invoice.paper.qtyPrice", { qty: l.quantity, price: usd(l.unitPrice) })}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="flex flex-col items-end px-5 pt-1.5 pb-5 @[480px]:px-8">
        <Total label={t("invoice.paper.subtotal")} value={usd(paper.total)} />
        <div className="flex items-baseline justify-end gap-8 pt-3">
          <span className="font-semibold">{t("invoice.paper.total")}</span>
          <span className="amount font-display text-[30px] leading-none font-semibold tracking-[-0.045em]">
            {usd(paper.total)}
          </span>
        </div>
        {paid ? (
          <>
            <Total
              label={t("invoice.paper.paid", {
                usd: usd(paper.total),
                at: paperDate(paid.at.slice(0, 10), { weekday: false, year: false }),
              })}
              value={
                paid.tx ? (
                  // the receipt's proof: the payment itself on Aevum (C18), in the PDF too
                  <a
                    href={`${AEVUM_EXPLORER_URL}/tx/${paid.tx}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 underline decoration-current/30 underline-offset-2 hover:decoration-current"
                  >
                    {t("invoice.paper.paidFrom", { address: shortAddress(paid.payer) })}
                    <ArrowUpRight className="size-3.5" aria-hidden />
                  </a>
                ) : (
                  t("invoice.paper.paidFrom", { address: shortAddress(paid.payer) })
                )
              }
              tone="paid"
            />
            <Total label={t("invoice.paper.balanceDue")} value={usd(0n)} strong />
          </>
        ) : null}
      </div>

      <div className="flex flex-col gap-4 border-t border-rule bg-paper/60 px-5 py-4 @[480px]:flex-row @[480px]:items-start @[480px]:justify-between @[480px]:px-8">
        {paper.note ? (
          <div className="min-w-0 flex-1">
            <p className="label mb-2 text-mute">{t("invoice.paper.note")}</p>
            <p className="inline-block max-w-full rounded-[22px] rounded-tl-[12px] border border-rule bg-card px-4 py-3 text-[15px] break-words whitespace-pre-line shadow-[0_1px_3px_rgb(22_22_23/0.08)]">
              {paper.note}
            </p>
          </div>
        ) : (
          <div className="hidden flex-1 @[480px]:block" />
        )}
        <div className="min-w-0">
          <p className="label mb-2 text-mute">{t("invoice.paper.payTo")}</p>
          <p className="text-body-sm font-semibold">
            {paper.from.business || t("invoice.paper.account", { name: first })}
          </p>
          {paper.from.business ? <p className="text-body-sm">{paper.from.name}</p> : null}
          {paper.from.address ? (
            <p className="text-body-sm break-words whitespace-pre-line text-mute">
              {paper.from.address}
            </p>
          ) : null}
          <a
            href={`${AEVUM_EXPLORER_URL}/address/${paper.issuer}`}
            target="_blank"
            rel="noreferrer"
            className="digits inline-flex items-center gap-1 text-[13px] text-mute hover:text-ink"
          >
            {t("invoice.paper.onAevum", { address: shortAddress(paper.issuer) })}
            <ArrowUpRight className="size-3.5" aria-hidden />
          </a>
        </div>
      </div>
    </article>
  )
}

function Total({
  label,
  value,
  tone,
  strong = false,
}: {
  label: ReactNode
  value: ReactNode
  tone?: "paid"
  strong?: boolean
}) {
  return (
    <div
      className={cn(
        // on a narrow paper the value drops under its label whole, instead of both wrapping word by word
        "flex flex-wrap justify-end gap-x-8 gap-y-0.5 py-1.5 text-body-sm [&>span]:whitespace-nowrap",
        tone === "paid" ? "text-delivered" : strong ? "font-semibold text-ink" : "text-mute",
      )}
    >
      <span>{label}</span>
      <span className="amount">{value}</span>
    </div>
  )
}

/** The receipt's tear, edge to edge of the paper (the notches sit on its border). */
function Tear() {
  return (
    <div aria-hidden className="relative flex h-6 items-center">
      <span className="absolute -left-[13px] size-6 rounded-full border border-rule bg-paper" />
      <span className="mx-[22px] w-full border-t-[1.5px] border-dashed border-input" />
      <span className="absolute -right-[13px] size-6 rounded-full border border-rule bg-paper" />
    </div>
  )
}
