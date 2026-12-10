"use client"
import { t } from "@uchi/i18n"
import Link from "next/link"
import { BillerLogo, billerName } from "@/components/ui/biller"
import { StatusPill } from "@/components/ui/status-pill"
import { useHref } from "@/lib/app/base"
import type { PaymentRow as Row } from "@/lib/app/client"
import { billAmount, clock, usd } from "@/lib/app/format"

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
          <span className="block truncate font-semibold">{billerName(p.serviceId)}</span>
          {/* who paid leads the line: on a phone the end of it is cut, and an AI app's name must survive */}
          <span className="block truncate text-body-sm text-mute">
            {p.by
              ? `${t("payment.by", { app: p.by })} · `
              : p.autoTopupId
                ? `${t("payment.byAuto")} · `
                : p.family
                  ? `${t("payment.byFamily", { name: p.family })} · `
                  : ""}
            <span className="digits">•••• {p.numberLast4}</span>
            {p.verifiedName ? ` · ${p.verifiedName}` : ""} · {clock(p.createdAt)}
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
