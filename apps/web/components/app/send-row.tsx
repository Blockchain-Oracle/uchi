"use client"
import type { SendView } from "@uchi/api"
import { AEVUM_EXPLORER_URL } from "@uchi/config"
import { t } from "@uchi/i18n"
import { ArrowUpRight } from "lucide-react"
import { cn } from "@/lib/app/cn"
import { shortAddress, usd, when } from "@/lib/app/format"

/**
 * A send in a list (Activity, Home's Recent), beside payments: an arrow disc, where it went, the dollars and the time,
 * and the transaction on Aevum, which is where a send lives once it left.
 */
export function SendRow({ s }: { s: SendView }) {
  const failed = s.status === "failed"
  const body = (
    <>
      <span
        aria-hidden
        className={cn(
          "grid size-11 shrink-0 place-items-center rounded-full",
          failed ? "bg-wash text-mute" : "bg-butter text-ink",
        )}
      >
        <ArrowUpRight className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-pretty max-sm:line-clamp-2 sm:truncate">
          {s.invoice
            ? t(
                s.invoice.kind === "given-back"
                  ? "activity.send.invoiceBack"
                  : "activity.send.invoicePaid",
                {
                  number: s.invoice.number,
                  name: s.invoice.name,
                },
              )
            : t(`activity.send.${s.status === "signing" ? "sending" : s.status}`)}
        </span>
        <span className="block text-body-sm text-pretty text-mute sm:truncate">
          {t("send.sentTo")} <span className="digits whitespace-nowrap">{shortAddress(s.to)}</span>{" "}
          · <span className="whitespace-nowrap">{when(s.createdAt)}</span>
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        <span
          className={cn(
            "amount font-display text-[17px] font-semibold tracking-[-0.02em]",
            failed && "text-mute line-through",
          )}
        >
          {usd(s.amount)}
        </span>
        {s.tx ? (
          // phones: the whole row is the way to Aevum, so the time keeps the width
          <span className="inline-flex items-center gap-1 text-body-sm text-mute">
            {/* phones keep the arrow (the row opens Aevum) and give the words to screen readers */}
            <span className="max-sm:sr-only">{t("activity.send.onAevum")}</span>
            <ArrowUpRight className="size-3.5" aria-hidden />
          </span>
        ) : null}
      </span>
    </>
  )
  const row = "flex items-center gap-3 rounded-lg px-4 py-3.5 sm:gap-4 sm:px-5"
  return (
    <li>
      {s.tx ? (
        <a
          href={`${AEVUM_EXPLORER_URL}/tx/${s.tx}`}
          target="_blank"
          rel="noreferrer"
          className={cn(row, "transition-colors hover:bg-paper")}
        >
          {body}
        </a>
      ) : (
        <div className={row}>{body}</div>
      )}
    </li>
  )
}
