"use client"
import { useQuery } from "@tanstack/react-query"
import { APP_BAND_READ_MS } from "@uchi/config"
import { localeTag, t } from "@uchi/i18n"
import { ArrowUpRight, Pause, Unplug } from "lucide-react"
import { useHref } from "@/lib/app/base"

export type Pauses = { paying: boolean; cards: boolean; aevumStoppedAt: string | null }

/**
 * While paying or card purchases are paused, or Aevum makes no blocks, a band on every page of the app (acceptance/
 * S07.md D-S07-9): what waits, what still works, and Status says why. Read every APP_BAND_READ_MS, so a pause or a
 * stopped chain reaches pages already open.
 */
export function PausedBanner({ initial }: { initial: Pauses }) {
  const href = useHref()
  const q = useQuery({
    queryKey: ["app-pauses"],
    queryFn: async (): Promise<Pauses> => {
      const r = await fetch("/api/status/paused", { cache: "no-store" })
      return r.ok ? ((await r.json()) as Pauses) : initial
    },
    initialData: initial,
    refetchInterval: APP_BAND_READ_MS,
  })
  const { paying, cards, aevumStoppedAt } = q.data
  if (!paying && !cards && !aevumStoppedAt) return null
  const since = aevumStoppedAt
    ? new Intl.DateTimeFormat(localeTag(), { hour: "2-digit", minute: "2-digit" }).format(
        new Date(aevumStoppedAt),
      )
    : ""
  return (
    <div
      role="status"
      className="flex min-h-11 flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-warning-surface px-4 py-2 text-center text-[14px] font-medium text-warning lg:rounded-t-frame"
    >
      <span className="inline-flex items-center gap-2">
        {aevumStoppedAt ? (
          <Unplug className="size-4 shrink-0" aria-hidden />
        ) : (
          <Pause className="size-4 shrink-0" aria-hidden />
        )}
        {aevumStoppedAt
          ? t("app.aevumStopped", { time: since })
          : t(
              paying && cards
                ? "app.paused.both"
                : paying
                  ? "app.paused.banner"
                  : "app.paused.cards",
            )}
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
