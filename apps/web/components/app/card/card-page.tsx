"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { AEVUM_EXPLORER_URL, SUPPORT_EMAIL } from "@uchi/config"
import { t } from "@uchi/i18n"
import { ArrowLeft, ArrowUpRight, Pause, Play, Snowflake } from "lucide-react"
import Link from "next/link"
import { useEffect, useState } from "react"
import { CardFace } from "@/components/app/card-teaser"
import { useMe } from "@/components/app/providers"
import { Last4 } from "@/components/ui/bill-line"
import { Button, ButtonLink } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { Panel, SectionHead, Skeleton, StatusLine } from "@/components/ui/panel"
import { Sheet } from "@/components/ui/sheet"
import { useHref } from "@/lib/app/base"
import {
  faceState,
  isLive,
  kindName,
  leftLine,
  purchaseOpen,
  sentence,
  shortDate,
  signCardOperation,
} from "@/lib/app/card"
import { api, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { usd } from "@/lib/app/format"
import { useMethodName } from "@/lib/app/passkey"
import { CardDetails } from "./details"
import { NewCard } from "./new-card"
import { PayOwed } from "./pay-owed"
import { PurchaseRow } from "./purchase-row"
import { ShareCard } from "./share-card"
import { Subscriptions } from "./subscriptions"
import { TryPanel } from "./try-panel"

/**
 * A card (`/app/card/[id]`): its face, Show details and Freeze, what it has left, the Try panel, its purchases, its
 * limit as a sentence with the kinds of shop, and Stop (surfaces/web-app.md § Card).
 */
export function CardPage({ id }: { id: string }) {
  const href = useHref()
  const qc = useQueryClient()
  const me = useMe().data
  const method = useMethodName()
  const q = useQuery({
    queryKey: keys.card(id),
    queryFn: () => api.card(id),
    enabled: me?.signedIn === true,
    retry: false,
    refetchInterval: (query) => {
      const d = query.state.data
      if (!d) return false
      const moving =
        d.purchases.some(purchaseOpen) ||
        d.card.state === "making" ||
        d.card.state === "stopping" ||
        d.card.state === "signing"
      return moving ? 2_500 : 15_000
    },
  })
  const [freezing, setFreezing] = useState(false)
  const [stopOpen, setStopOpen] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [stopNote, setStopNote] = useState<{ id?: string; text?: string } | null>(null)
  const [making, setMaking] = useState(false)
  const [changing, setChanging] = useState(false)
  const loaded = q.data !== undefined
  // a decline's fix lands here with ?change=1: the change sheet opens at once
  useEffect(() => {
    if (!loaded) return
    if (
      new URLSearchParams(window.location.search).get("change") === "1" &&
      !q.data?.card.agentGrantId
    )
      setChanging(true)
  }, [loaded])

  if (me && !me.signedIn)
    return (
      <Panel className="mt-6 text-center">
        <p className="font-display text-[20px] font-semibold">{t("card.signedOut")}</p>
        <ButtonLink
          className="mt-4"
          href={`${href("/sign-in")}?next=${encodeURIComponent(`/card/${id}`)}`}
        >
          {t("condition.session-expired.fix")}
        </ButtonLink>
      </Panel>
    )
  if (!me || q.isPending) return <PageSkeleton />
  if (q.isError || !q.data)
    return (
      <Panel className="mt-6 text-center">
        <p className="font-display text-[20px] font-semibold">{t("card.notFound")}</p>
        <ButtonLink className="mt-4" href={href("/card")} variant="secondary">
          {t("card.back")}
        </ButtonLink>
      </Panel>
    )

  const { card: c, purchases, owed, limits, share, subscriptions } = q.data
  const openHolds = purchases.filter(purchaseOpen).length
  const live = isLive(c)
  const refresh = () => qc.invalidateQueries({ queryKey: keys.card(id) })

  async function freeze() {
    setFreezing(true)
    await api.cardFreeze(c.id, c.state !== "frozen").catch(() => null)
    await refresh()
    setFreezing(false)
  }

  async function stop() {
    setStopping(true)
    setStopNote(null)
    const prepared = await api.cardStop(c.id).catch(() => null)
    const out = prepared ? await signCardOperation(prepared) : ({ kind: "failed" } as const)
    setStopping(false)
    if (out.kind === "sent") {
      setStopOpen(false)
      await refresh()
      return
    }
    setStopNote(
      out.kind === "cancelled"
        ? { text: t("card.stop.cancelled") }
        : out.kind === "condition"
          ? { id: out.id }
          : { text: t("system.error.title") },
    )
  }

  return (
    <div className="flex w-full flex-col gap-5">
      <header className="flex items-center gap-3">
        <Link
          href={href("/card")}
          aria-label={t("card.back")}
          className="grid size-11 shrink-0 place-items-center rounded-full border border-rule bg-card transition-colors hover:bg-wash"
        >
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <p className="label text-mute">{t("card.back")}</p>
      </header>

      {/* on a phone the columns open up (contents) so the card, Try and the purchases come before the limit and Stop */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] lg:items-start">
        <div className="flex flex-col gap-5 max-lg:contents">
          <section
            aria-labelledby="card-name"
            className="rounded-xl border border-rule bg-card p-5 max-lg:order-1 sm:p-6"
          >
            <CardFace
              name={c.name}
              last4={c.last4}
              state={faceState(c)}
              className="mx-auto max-w-[420px]"
            />
            <div className="mt-5 flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h1
                  id="card-name"
                  className="font-display text-[26px] leading-tight font-semibold tracking-[-0.035em]"
                >
                  {c.name}
                </h1>
                <p className="mt-1 text-body-md text-mute">{leftLine(c)}</p>
              </div>
              {c.spent !== null && !c.onePurchase ? (
                <p className="amount font-mono text-[12px] text-mute">
                  {t("card.leftOf", { spent: usd(c.spent), cap: usd(c.cap) })}
                </p>
              ) : null}
            </div>
            {c.spent !== null && !c.onePurchase ? <LimitBar spent={c.spent} cap={c.cap} /> : null}

            {BigInt(owed) > 0n ? (
              <div className="mt-4">
                <PayOwed cardId={c.id} owed={owed} />
              </div>
            ) : null}

            {c.state === "frozen" ? (
              <p className="mt-4 flex items-start gap-2 rounded-lg bg-wash p-3 text-body-sm">
                <Snowflake className="mt-0.5 size-4 shrink-0" aria-hidden />
                {c.frozenByUchi
                  ? t("card.frozen.uchi", { reason: c.frozenByUchi, support: SUPPORT_EMAIL })
                  : t("card.frozen.banner")}
              </p>
            ) : null}
            {c.state === "making" || c.state === "signing" ? (
              <div className="mt-4">
                <StatusLine>{t("card.making.body")}</StatusLine>
              </div>
            ) : null}
            {c.state === "stopping" ? (
              <div className="mt-4">
                <StatusLine>{t("card.stopping.banner")}</StatusLine>
              </div>
            ) : null}
            {c.state === "stopped" || c.state === "ended" || c.state === "failed" ? (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-paper p-3">
                <p className="text-body-sm">
                  {c.agentGrantId && c.state !== "failed"
                    ? // an AI app's card ends with its allowance; the way back is that allowance
                      t("card.agents.over", { date: shortDate(c.stoppedAt ?? c.endsAt) })
                    : c.state === "ended"
                      ? t("card.ended.banner", { date: shortDate(c.endsAt) })
                      : c.state === "stopped"
                        ? t("card.stopped.banner", { date: shortDate(c.stoppedAt ?? c.endsAt) })
                        : t("condition.issuer-down")}
                </p>
                {c.agentGrantId ? (
                  <ButtonLink size="sm" href={href(`/autopay/${c.agentGrantId}`)}>
                    {t("card.agents.open")}
                  </ButtonLink>
                ) : (
                  <Button size="sm" onClick={() => setMaking(true)}>
                    {t("card.getNew")}
                  </Button>
                )}
              </div>
            ) : null}

            {live ? (
              <div className="mt-5">
                <CardDetails
                  cardId={c.id}
                  lead={
                    c.frozenByUchi ? null : (
                      <Button
                        variant={c.state === "frozen" ? "primary" : "secondary"}
                        onClick={() => void freeze()}
                        busy={freezing}
                        aria-busy={freezing}
                      >
                        {c.state === "frozen" ? (
                          <Play className="size-4" aria-hidden />
                        ) : (
                          <Pause className="size-4" aria-hidden />
                        )}
                        {c.state === "frozen" ? t("card.unfreeze") : t("card.freeze")}
                      </Button>
                    )
                  }
                />
              </div>
            ) : null}
          </section>

          <section aria-labelledby="limit" className="flex flex-col gap-3 max-lg:order-4">
            <SectionHead id="limit" title={t("card.limit.title")} />
            <Panel className="flex flex-col gap-4">
              {/* a card that can't spend any more keeps its sentence, struck, as a record */}
              <p
                className={cn(
                  "font-display text-[19px] leading-snug font-semibold tracking-[-0.02em] text-balance",
                  (c.state === "stopped" || c.state === "ended") && "text-mute line-through",
                )}
              >
                {sentence(c)}
              </p>
              <div>
                <p className="label text-mute">{t("card.limit.kinds")}</p>
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {[0, 1, 2, 3, 4].map((k) => {
                    const on = c.shopKinds.includes(k)
                    return (
                      <li
                        key={k}
                        className={cn(
                          "rounded-full px-3 py-1 text-[13px] font-semibold",
                          on ? "bg-wash text-ink" : "bg-paper text-mute line-through",
                        )}
                      >
                        {kindName(k)}
                      </li>
                    )
                  })}
                </ul>
                <p className="mt-2 text-body-sm text-mute">{t("card.limit.never")}</p>
              </div>
              {c.approveTx ? (
                <a
                  href={`${AEVUM_EXPLORER_URL}/tx/${c.approveTx}`}
                  target="_blank"
                  rel="noreferrer"
                  className="hit-44 inline-flex w-fit items-center gap-1 text-[14px] font-semibold underline-offset-4 hover:underline"
                >
                  {t("card.limit.onChain")}
                  <ArrowUpRight className="size-4" aria-hidden />
                  <span className="sr-only">{t("app.newTab")}</span>
                </a>
              ) : null}
              {live && c.agentGrantId ? (
                <div className="flex flex-col items-start gap-3">
                  <p className="text-body-sm text-pretty">{t("card.agents.line")}</p>
                  <ButtonLink variant="secondary" href={href(`/autopay/${c.agentGrantId}`)}>
                    {t("card.agents.open")}
                  </ButtonLink>
                </div>
              ) : live ? (
                <div>
                  <Button variant="secondary" onClick={() => setChanging(true)}>
                    {t("card.limit.change")}
                  </Button>
                </div>
              ) : null}
              {limits.length > 0 ? (
                <div className="border-t border-rule pt-4">
                  <p className="label text-mute">{t("card.limit.before")}</p>
                  <ul className="mt-2 flex flex-col gap-2">
                    {limits.map((l) => (
                      <li key={`${l.startsAt}-${l.cap}`} className="text-body-sm">
                        <span className="text-mute line-through decoration-rule">
                          {sentence({ ...l, endsAt: c.endsAt, onePurchase: c.onePurchase })}
                        </span>{" "}
                        {l.endedAt ? (
                          <span className="text-mute">
                            · {t("card.limit.until", { date: shortDate(l.endedAt) })}
                          </span>
                        ) : null}
                        {l.approveTx ? (
                          <a
                            href={`${AEVUM_EXPLORER_URL}/tx/${l.approveTx}`}
                            target="_blank"
                            rel="noreferrer"
                            className="ml-1.5 inline-flex items-center gap-0.5 font-semibold underline-offset-4 hover:underline"
                          >
                            {t("purchase.step.link")}
                            <ArrowUpRight className="size-3.5" aria-hidden />
                            <span className="sr-only">{t("app.newTab")}</span>
                          </a>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </Panel>
          </section>

          {live ? (
            <div className="max-lg:order-4">
              <ShareCard c={c} share={share} />
            </div>
          ) : null}

          {live && !c.agentGrantId ? (
            <section aria-labelledby="danger" className="flex flex-col gap-3 max-lg:order-5">
              <SectionHead id="danger" title={t("card.danger")} />
              <Panel className="flex flex-wrap items-center justify-between gap-3">
                <p className="max-w-sm text-body-sm text-mute">{t("card.stop.body")}</p>
                <Button variant="secondary" onClick={() => setStopOpen(true)}>
                  {t("card.stop")}
                </Button>
              </Panel>
            </section>
          ) : null}
        </div>

        <div className="flex flex-col gap-5 max-lg:contents">
          {live ? (
            <div className="max-lg:order-2">
              <TryPanel c={c} purchases={purchases} />
            </div>
          ) : null}
          <section aria-labelledby="purchases" className="flex flex-col gap-3 max-lg:order-3">
            <SectionHead id="purchases" title={t("card.purchases.title")} />
            {purchases.length === 0 ? (
              <Panel>
                <p className="text-body-sm text-mute">{t("card.purchases.empty")}</p>
              </Panel>
            ) : (
              <ul className="flex flex-col rounded-xl border border-rule bg-card py-1.5">
                {purchases.map((p) => (
                  <PurchaseRow key={p.id} p={p} card={false} />
                ))}
              </ul>
            )}
          </section>
          <div className="max-lg:order-3">
            <Subscriptions cardId={c.id} list={subscriptions} live={live} onChange={refresh} />
          </div>
        </div>
      </div>

      <Sheet
        open={stopOpen}
        onClose={() => setStopOpen(false)}
        title={t("card.stop")}
        locked={stopping}
      >
        <div className="flex flex-col gap-4 px-5 pt-4 pb-6 lg:px-6">
          {/* which card, and what is still moving on it: the page's own paragraph isn't repeated */}
          <div className="flex items-center gap-3 rounded-lg bg-wash p-3">
            <span aria-hidden className="aspect-[1.586] w-12 shrink-0 rounded-md bg-ink" />
            <p className="min-w-0 font-semibold">
              {c.name}
              {c.last4 ? <Last4 n={c.last4} className="ml-1 text-mute" /> : null}
            </p>
          </div>
          <p className="text-body-md">{t("card.stop.sheet")}</p>
          {openHolds > 0 ? (
            <p className="text-body-sm text-mute">
              {t("card.stop.holds", { n: String(openHolds) })}
            </p>
          ) : null}
          {stopNote?.id ? <ConditionLine id={stopNote.id} values={{}} /> : null}
          {stopNote?.text ? <p className="text-body-sm text-mute">{stopNote.text}</p> : null}
          <Button size="lg" onClick={() => void stop()} busy={stopping} aria-busy={stopping}>
            {t("card.stop.confirm", { method })}
          </Button>
        </div>
      </Sheet>
      <NewCard open={making} onClose={() => setMaking(false)} />
      {live ? (
        <NewCard
          key={c.approveTx ?? c.id}
          open={changing}
          onClose={() => setChanging(false)}
          change={c}
        />
      ) : null}
    </div>
  )
}

/** What this period has spent against its cap: ink to the spent share, the rest a wash. */
export function LimitBar({ spent, cap }: { spent: string; cap: string }) {
  const s = BigInt(spent)
  const c = BigInt(cap) || 1n
  const pct = Number((s * 1000n) / c) / 10
  return (
    <div aria-hidden className="mt-3 h-2 overflow-hidden rounded-full bg-wash">
      <span
        className="block h-full rounded-full bg-ink transition-[width] duration-500"
        style={{ width: `${Math.min(100, Math.max(pct > 0 ? 2 : 0, pct))}%` }}
      />
    </div>
  )
}

function PageSkeleton() {
  return (
    <div className="grid w-full gap-5 lg:grid-cols-2">
      <Skeleton className="aspect-[1.2] rounded-xl" />
      <Skeleton className="h-64 rounded-xl" />
    </div>
  )
}
