"use client"
import type { AccountRefusalView } from "@uchi/api"
import { t } from "@uchi/i18n"
import { OctagonX } from "lucide-react"
import Link from "next/link"
import { billerName } from "@/components/ui/biller"
import { refusalWords } from "@/lib/app/allowance"
import { useHref } from "@/lib/app/base"
import { clock } from "@/lib/app/format"

/**
 * What Aevum refused an AI app, in a list beside payments: the app, the reason with its numbers, and a way to its
 * allowance page, where the refused transaction is linked (D-S05-14).
 */
export function RefusalRow({ r }: { r: AccountRefusalView }) {
  const href = useHref()
  const what =
    r.asked.shop ??
    (r.asked.serviceId
      ? `${billerName(r.asked.serviceId)} •••• ${r.asked.numberLast4 ?? ""}`
      : null)
  return (
    <li>
      <Link
        href={href(`/autopay/${r.grantId}`)}
        className="flex items-center gap-3 rounded-lg px-4 py-3.5 transition-colors hover:bg-paper sm:gap-4 sm:px-5"
      >
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-danger-surface text-danger">
          <OctagonX className="size-5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">
            {t("refused.title", { app: r.appName })}
          </span>
          <span className="block text-body-sm text-pretty text-mute">
            {refusalWords(r, r.appName)}
            {what ? ` · ${what}` : ""} · {clock(r.createdAt)}
          </span>
        </span>
        <span className="inline-flex h-7 shrink-0 items-center rounded-full bg-danger-surface px-3 text-[13px] font-semibold text-danger">
          {t("refused.pill")}
        </span>
      </Link>
    </li>
  )
}
