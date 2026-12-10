"use client"
import type { AccountRefusalView } from "@uchi/api"
import { t } from "@uchi/i18n"
import { OctagonX } from "lucide-react"
import Link from "next/link"
import { billerName } from "@/components/ui/biller"
import { refusalWords } from "@/lib/app/allowance"
import { useHref } from "@/lib/app/base"
import { when } from "@/lib/app/format"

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
  const pill = (className: string) => (
    <span
      className={`inline-flex h-7 items-center gap-1.5 rounded-full bg-danger-surface pr-3 pl-2.5 text-[13px] font-semibold whitespace-nowrap text-danger ${className}`}
    >
      <OctagonX className="size-3.5" strokeWidth={2.5} aria-hidden />
      {t("refused.pill")}
    </span>
  )
  // laid out as a payment row: the state under the text on phones, so the reason keeps the row's width
  return (
    <li>
      <Link
        href={href(`/autopay/${r.grantId}`)}
        className="flex items-center gap-3 rounded-lg px-4 py-3.5 transition-colors hover:bg-paper sm:gap-4 sm:px-5"
      >
        <span className="grid size-11 shrink-0 place-items-center self-start rounded-xl bg-danger-surface text-danger sm:self-center">
          <OctagonX className="size-5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-pretty">
            {t("refused.title", { app: r.appName })}
          </span>
          <span className="line-clamp-2 text-body-sm text-pretty text-mute">
            {refusalWords(r, r.appName)}
            {what ? ` · ${what}` : ""} ·{" "}
            <span className="whitespace-nowrap">{when(r.createdAt)}</span>
          </span>
          {pill("mt-1.5 sm:hidden")}
        </span>
        {pill("w-[132px] shrink-0 justify-center max-sm:hidden")}
      </Link>
    </li>
  )
}
