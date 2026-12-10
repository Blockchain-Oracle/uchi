"use client"
import { useQuery } from "@tanstack/react-query"
import { t } from "@uchi/i18n"
import { ArrowRight, Plus } from "lucide-react"
import Link from "next/link"
import { useEffect, useState } from "react"
import { CardFace } from "@/components/app/card-teaser"
import { useMe } from "@/components/app/providers"
import { Button, ButtonLink } from "@/components/ui/button"
import { Panel, SectionHead, Skeleton } from "@/components/ui/panel"
import { useHref } from "@/lib/app/base"
import { faceState, isLive, leftLine, purchaseOpen } from "@/lib/app/card"
import { api, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { NewCard } from "./new-card"
import { PurchaseRow } from "./purchase-row"

/**
 * Card (`/app/card`): every card with what it has left, Get a card, and the latest purchases across them. Empty:
 * the card's promise and one way in (surfaces/web-app.md § Card).
 */
export function CardsPage() {
  const href = useHref()
  const me = useMe().data
  const member = me?.signedIn === true
  const [making, setMaking] = useState(false)
  // a decline on a stopped card lands here with ?new=1: Get a card opens at once
  useEffect(() => {
    if (member && new URLSearchParams(window.location.search).get("new") === "1") setMaking(true)
  }, [member])
  const q = useQuery({
    queryKey: keys.cards,
    queryFn: api.cards,
    enabled: member,
    refetchInterval: (query) =>
      query.state.data?.purchases.some(purchaseOpen) ||
      query.state.data?.cards.some((c) => c.state === "making" || c.state === "stopping")
        ? 3_000
        : 20_000,
  })

  if (me && !member) return <Empty signedOut onGet={() => undefined} />
  if (!me || q.isPending) return <ListSkeleton />
  // the cards that can still buy first, the person's own ahead of an AI app's; stopped ones after (newest first within)
  const rank = (c: (typeof all)[number]) => (isLive(c) ? 0 : 2) + (c.agentGrantId ? 1 : 0)
  const all = q.data?.cards ?? []
  const cards = [...all].sort((a, b) => rank(a) - rank(b))
  const purchases = q.data?.purchases ?? []

  return (
    <div className="flex w-full flex-col gap-6">
      {cards.length === 0 ? (
        <Empty onGet={() => setMaking(true)} />
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="font-display text-page-title">{t("card.title")}</h1>
              <p className="mt-1.5 max-w-xl text-body-md text-mute">{t("card.line")}</p>
            </div>
            <Button onClick={() => setMaking(true)}>
              <Plus className="size-4" aria-hidden />
              {t("card.get")}
            </Button>
          </div>
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {cards.map((c) => (
              <li key={c.id}>
                <Link
                  href={href(`/card/${c.id}`)}
                  className="group flex h-full flex-col gap-4 rounded-xl border border-rule bg-card p-4 transition-[translate,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-lift sm:p-5"
                >
                  <CardFace name={c.name} last4={c.last4} state={faceState(c)} />
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{c.name}</span>
                      <span className="mt-0.5 block text-body-sm text-mute">{leftLine(c)}</span>
                    </span>
                    {/* green is kept for delivered and money in: a live card wears the held style */}
                    <span
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold",
                        c.state === "ready" || c.state === "frozen" || c.state === "making"
                          ? "bg-wash text-ink"
                          : "bg-paper text-mute",
                      )}
                    >
                      {c.state === "ready" ? (
                        <span aria-hidden className="size-1.5 rounded-full bg-live" />
                      ) : null}
                      {t(`card.state.${c.state}`)}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <section aria-labelledby="purchases" className="flex flex-col gap-3">
            <SectionHead id="purchases" title={t("card.purchases.title")} />
            {purchases.length === 0 ? (
              <Panel>
                <p className="text-body-sm text-mute">{t("card.purchases.empty")}</p>
              </Panel>
            ) : (
              <ul className="flex flex-col rounded-xl border border-rule bg-card py-1.5">
                {purchases.slice(0, 12).map((p) => (
                  <PurchaseRow key={p.id} p={p} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
      <NewCard open={making} onClose={() => setMaking(false)} />
    </div>
  )
}

function Empty({ signedOut = false, onGet }: { signedOut?: boolean; onGet: () => void }) {
  const href = useHref()
  return (
    <div
      data-wide
      className="grid w-full gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-5"
    >
      <section className="flex flex-col justify-center rounded-xl border border-rule bg-card p-6 sm:p-8 lg:p-10">
        <h1 className="font-display text-page-title text-balance">{t("card.empty.title")}</h1>
        <p className="mt-2 max-w-md text-body-md text-mute text-pretty">{t("card.empty.body")}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          {signedOut ? (
            <ButtonLink href={`${href("/sign-in")}?next=${encodeURIComponent("/card")}`} size="lg">
              {t("card.signedOut")}
              <ArrowRight className="size-4" aria-hidden />
            </ButtonLink>
          ) : (
            <Button size="lg" onClick={onGet}>
              {t("card.get")}
            </Button>
          )}
        </div>
        <p className="mt-6 text-body-sm text-mute">{t("card.testNote")}</p>
      </section>
      <div className="relative order-first grid min-h-[260px] place-items-center overflow-hidden rounded-xl bg-ink p-8 sm:min-h-[360px] lg:order-none">
        <span className="glow" />
        <span aria-hidden className="dot-grid absolute inset-0 opacity-40" />
        <div className="relative w-full max-w-[360px] -rotate-6 transition-transform duration-500 hover:rotate-0 motion-reduce:transition-none">
          <CardFace className="shadow-pop ring-1 ring-white/10" />
        </div>
      </div>
    </div>
  )
}

function ListSkeleton() {
  return (
    <div className="flex w-full flex-col gap-6">
      <Skeleton className="h-10 w-48" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Skeleton className="aspect-[1.3] rounded-xl" />
        <Skeleton className="aspect-[1.3] rounded-xl max-sm:hidden" />
      </div>
    </div>
  )
}
