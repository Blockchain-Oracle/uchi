"use client"
import { t } from "@uchi/i18n"
import Link from "next/link"
import { Last4 } from "@/components/ui/bill-line"
import { BillerLogo, billerName } from "@/components/ui/biller"
import { StatusPill } from "@/components/ui/status-pill"
import { useHref } from "@/lib/app/base"
import type { PaymentRow as Row } from "@/lib/app/client"
import { billAmount, usd, when } from "@/lib/app/format"

/** A payment in a list: the biller's logo on its kind's tint, who it was for, both amounts and the state (under the detail on phones). */
export function PaymentRow({ p, compact = false }: { p: Row; compact?: boolean }) {
  const href = useHref()
  return (
    <li>
      <Link
        href={href(`/payments/${p.id}`)}
        className="flex items-center gap-3 rounded-lg px-4 py-3.5 transition-colors hover:bg-paper sm:gap-4 sm:px-5"
      >
        <BillerLogo serviceId={p.serviceId} kind={p.kind} tile size="size-11" />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-pretty max-sm:line-clamp-2 sm:truncate">
            {billerName(p.serviceId)}
          </span>
          {/* who paid leads the line; on a phone it wraps, the last four and the time each kept whole */}
          <span className="block text-body-sm text-pretty text-mute sm:truncate">
            {p.by
              ? `${t("payment.by", { app: p.by })} · `
              : p.autoTopupId
                ? `${t("payment.byAuto")} · `
                : p.family
                  ? `${t("payment.byFamily", { name: p.family })} · `
                  : ""}
            <Last4 n={p.numberLast4} />
            {p.verifiedName ? ` · ${p.verifiedName}` : ""} ·{" "}
            <span className="whitespace-nowrap">{when(p.createdAt)}</span>
          </span>
          {/* phones: the state under the detail, so the number keeps its width */}
          <StatusPill status={p.status} className={compact ? "mt-1.5" : "mt-1.5 sm:hidden"} />
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="amount font-display text-[17px] font-semibold tracking-[-0.02em]">
            {billAmount(p.kobo, p.serviceId)}
          </span>
          <span className="amount text-body-sm text-mute">{usd(p.usd)}</span>
        </span>
        {compact ? null : (
          <StatusPill status={p.status} className="w-[132px] justify-center max-sm:hidden" />
        )}
      </Link>
    </li>
  )
}
