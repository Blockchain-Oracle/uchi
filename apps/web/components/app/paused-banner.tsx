"use client"
import { useQuery } from "@tanstack/react-query"
import { t } from "@uchi/i18n"
import { ArrowUpRight, Pause } from "lucide-react"
import { useHref } from "@/lib/app/base"

type Paused = { paused: boolean; reason: string | null }

/**
 * While paying is paused, a band on every page of the app (acceptance/S07.md D-S07-9): new payments wait, refunds
 * still work, and Status says why. Read every minute, so a pause reaches pages already open.
 */
export function PausedBanner({ initial }: { initial: Paused }) {
  const href = useHref()
  const q = useQuery({
    queryKey: ["paying-paused"],
    queryFn: async (): Promise<Paused> => {
      const r = await fetch("/api/status/paused", { cache: "no-store" })
      return r.ok ? ((await r.json()) as Paused) : initial
    },
    initialData: initial,
    refetchInterval: 60_000,
  })
  if (!q.data.paused) return null
  return (
    <div
      role="status"
      className="flex min-h-11 flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-warning-surface px-4 py-2 text-center text-[14px] font-medium text-warning lg:rounded-t-frame"
    >
      <span className="inline-flex items-center gap-2">
        <Pause className="size-4 shrink-0" aria-hidden />
        {t("app.paused.banner")}
      </span>
      <a
        href={href("/status")}
        className="inline-flex items-center gap-0.5 font-semibold underline underline-offset-4"
      >
        {t("app.paused.status")}
        <ArrowUpRight className="size-3.5" aria-hidden />
      </a>
    </div>
  )
}
