"use client"
import type { SubscriptionView } from "@uchi/api"
import { localeTag, t } from "@uchi/i18n"
import { Ban } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Panel, SectionHead } from "@/components/ui/panel"
import { api } from "@/lib/app/client"
import { usd, when } from "@/lib/app/format"
import { ShopGlyph } from "./purchase-row"

const day = (at: string) =>
  new Intl.DateTimeFormat(localeTag(), { day: "numeric", month: "short" }).format(new Date(at))

/**
 * Shops that charge this card again and again (A26, C20), with Stop this shop: the gateway then declines that shop
 * on this card before any hold, and the decline is listed like any other. Allow again lifts it.
 */
export function Subscriptions({
  cardId,
  list,
  live,
  onChange,
}: {
  cardId: string
  list: SubscriptionView[]
  live: boolean
  onChange: () => unknown
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  async function set(s: SubscriptionView, stopped: boolean) {
    setBusy(s.shopKey)
    setFailed(null)
    const r = await api.cardShop(cardId, s.shop, stopped).catch(() => null)
    if (r?.kind !== "done") setFailed(s.shopKey)
    await onChange()
    setBusy(null)
  }

  return (
    <section id="shops" aria-labelledby="subscriptions" className="flex scroll-mt-6 flex-col gap-3">
      <SectionHead id="subscriptions" title={t("card.subs.title")} />
      {list.length === 0 ? (
        <Panel>
          <p className="text-body-sm text-mute">{t("card.subs.empty")}</p>
        </Panel>
      ) : (
        <ul className="flex flex-col rounded-xl border border-rule bg-card py-1.5">
          {list.map((s) => {
            const stopped = s.stoppedAt !== null
            return (
              <li
                key={s.shopKey}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 not-last:border-b not-last:border-rule"
              >
                <ShopGlyph kind={s.shopKind} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{s.shop}</p>
                  <p className="text-body-sm text-mute">
                    {stopped
                      ? t("card.subs.stoppedLine", {
                          date: day(s.stoppedAt ?? ""),
                          n: String(s.declinedSince),
                        })
                      : s.lastAt && s.lastUsd
                        ? t(s.nextAt ? "card.subs.line" : "card.subs.lineNoNext", {
                            usd: usd(s.lastUsd),
                            last: when(s.lastAt),
                            next: s.nextAt ? when(s.nextAt) : "",
                            n: String(s.charges),
                          })
                        : null}
                  </p>
                  {failed === s.shopKey ? (
                    <p role="alert" className="mt-1 text-body-sm text-danger">
                      {t("system.error.title")}
                    </p>
                  ) : null}
                </div>
                {stopped ? (
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-danger-surface pr-3 pl-2.5 text-[13px] font-semibold text-danger">
                      <Ban className="size-3.5" strokeWidth={2.5} aria-hidden />
                      {t("card.subs.stopped")}
                    </span>
                    <Button
                      size="sm"
                      variant="quiet"
                      busy={busy === s.shopKey}
                      onClick={() => void set(s, false)}
                    >
                      {t("card.subs.allow")}
                    </Button>
                  </div>
                ) : live ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    busy={busy === s.shopKey}
                    onClick={() => void set(s, true)}
                  >
                    {t("card.subs.stop")}
                  </Button>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
