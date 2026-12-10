"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { HolderView, OpenShareView } from "@uchi/api"
import { t } from "@uchi/i18n"
import { ShieldCheck, Smartphone, Snowflake } from "lucide-react"
import { useState } from "react"
import { CardFace } from "@/components/app/card-teaser"
import { Button } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { Panel, SectionHead, Skeleton } from "@/components/ui/panel"
import { TestNetworkChip } from "@/components/ui/qday"
import {
  faceState,
  isLive,
  leftLine,
  periodWord,
  purchaseOpen,
  type Refresh,
  sentence,
  shortDate,
  type TryOps,
} from "@/lib/app/card"
import { ApiError, api, keys } from "@/lib/app/client"
import { usd } from "@/lib/app/format"
import { LimitBar } from "./card-page"
import { CardDetails } from "./details"
import { PurchaseRow } from "./purchase-row"
import { TryPanel } from "./try-panel"

/**
 * `/c/<code>` (flows/card.md § A card for someone at home): before the tap, whose card it is and Keep this card on
 * this phone; after it, the holder's own page. Another phone is told to ask for a new link.
 */
export function SharedCard({ code, initial }: { code: string; initial: OpenShareView }) {
  const [shareId, setShareId] = useState(initial.shareId)
  if (shareId) return <Holder shareId={shareId} sharer={initial.sharerName} />
  if (initial.state === "taken" || initial.state === "ended")
    return (
      <Ended
        id={initial.state === "taken" ? "card-link-taken" : "card-link-ended"}
        share={initial}
      />
    )
  return <Keep code={code} share={initial} onHeld={setShareId} />
}

function Keep({
  code,
  share,
  onHeld,
}: {
  code: string
  share: OpenShareView
  onHeld: (id: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [stop, setStop] = useState<string | null>(null)

  async function keep() {
    setBusy(true)
    setStop(null)
    const r = await api.claimShare(code).catch(() => null)
    setBusy(false)
    if (r?.kind === "held") return onHeld(r.shareId)
    setStop(r?.kind === "condition" ? r.id : "system")
  }

  return (
    <div className="flex flex-col gap-5 pb-6">
      <section className="flex flex-col gap-5 rounded-[26px] border border-rule bg-card p-5 sm:p-6">
        <CardFace name={share.card.name} last4={null} className="mx-auto w-full max-w-[360px]" />
        <div className="text-center">
          <h1 className="font-display text-[26px] leading-tight font-semibold tracking-[-0.035em] text-balance">
            {t("holder.from", { sharer: share.sharerName })}
          </h1>
          <p className="amount mt-2 font-display text-[30px] leading-none font-semibold tracking-[-0.04em]">
            {usd(share.card.cap)}
          </p>
          <p className="mt-1.5 text-[14px] text-mute">
            {t("card.share.line", { name: share.name, period: periodWord(share.card.period) })}
          </p>
        </div>
        <p className="text-body-md text-mute">
          {t("holder.open.body", { sharer: share.sharerName })}
        </p>
        {stop ? (
          stop === "system" ? (
            <p role="status" className="text-body-sm">
              {t("system.error.title")}
            </p>
          ) : (
            <ConditionLine id={stop} values={{ sharer: share.sharerName }} />
          )
        ) : null}
        <Button size="lg" onClick={() => void keep()} busy={busy} aria-busy={busy}>
          <Smartphone className="size-5" aria-hidden />
          {t("holder.keep")}
        </Button>
      </section>
      <Footer />
    </div>
  )
}

function Ended({ id, share }: { id: string; share: OpenShareView }) {
  return (
    <div className="flex flex-col gap-5 pb-6">
      <section className="flex flex-col gap-5 rounded-[26px] border border-rule bg-card p-5 sm:p-6">
        <CardFace
          name={share.card.name}
          last4={null}
          state="ended"
          className="mx-auto w-full max-w-[360px]"
        />
        <h1 className="sr-only">{t("c.title")}</h1>
        <ConditionLine id={id} values={{ sharer: share.sharerName }} />
      </section>
      <Footer />
    </div>
  )
}

function Footer() {
  return (
    <>
      <p className="flex gap-2.5 text-[14px] text-mute">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-delivered" aria-hidden />
        {t("c.promise")}
      </p>
      <TestNetworkChip mark />
    </>
  )
}

/** The holder's page: the card, what's left, Show details, Try the card and their purchases; nothing to change. */
function Holder({ shareId, sharer }: { shareId: string; sharer: string }) {
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: keys.holder(shareId),
    queryFn: () => api.holder(shareId),
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
    refetchInterval: (query) => (query.state.data?.purchases.some(purchaseOpen) ? 2_500 : 15_000),
  })
  if (q.error instanceof ApiError && q.error.status === 404)
    return (
      <div className="flex flex-col gap-5 pb-6">
        <Panel className="flex flex-col gap-2">
          <h1 className="font-display text-[22px] font-semibold tracking-[-0.03em]">
            {t("holder.gone")}
          </h1>
          <p className="text-body-md text-mute">{t("holder.gone.body", { sharer })}</p>
        </Panel>
        <Footer />
      </div>
    )
  const d = q.data
  if (!d)
    return (
      <div className="flex flex-col gap-5">
        <Skeleton className="aspect-[1.2] rounded-xl" />
        <Skeleton className="h-40 rounded-xl" />
      </div>
    )
  return (
    <HolderPage d={d} refresh={() => qc.invalidateQueries({ queryKey: keys.holder(shareId) })} />
  )
}

function HolderPage({ d, refresh }: { d: HolderView; refresh: Refresh }) {
  const c = d.card
  const sharer = d.share.sharerName
  const live = c.state === "ready" || c.state === "frozen"
  const ops: TryOps = {
    send: (kind, cents) => api.holderTry(d.share.id, kind, cents),
    byIssuer: (token) => api.holderPurchaseByIssuer(d.share.id, token),
    shop: (id, action) => api.holderShop(d.share.id, id, action),
    refresh,
    purchaseHref: null,
  }
  return (
    <div className="flex flex-col gap-5 pb-6">
      <section
        aria-labelledby="card-name"
        className="rounded-xl border border-rule bg-card p-5 sm:p-6"
      >
        <CardFace
          name={c.name}
          last4={c.last4}
          state={faceState(c)}
          className="mx-auto max-w-[420px]"
        />
        <p className="label mt-5 text-mute">{t("holder.mine", { sharer })}</p>
        <h1 id="card-name" className="mt-1 text-[17px] font-semibold">
          {c.name}
        </h1>
        {/* what the holder can still spend leads (D-S04-12): the money large, its period and the card's end under it */}
        {isLive(c) && c.left !== null && c.periodEndsAt !== null && !c.onePurchase ? (
          <>
            <p className="amount mt-3 font-display text-money-lg">{usd(c.left)}</p>
            <p className="mt-2 text-body-md text-mute">
              {t("holder.leftUntil", { date: shortDate(c.periodEndsAt) })} ·{" "}
              {t("card.ends", { date: shortDate(c.endsAt) })}
            </p>
          </>
        ) : (
          <p className="mt-1 text-body-md text-mute">{leftLine(c)}</p>
        )}
        {c.spent !== null && !c.onePurchase ? (
          <p className="amount mt-4 font-mono text-[12px] text-mute">
            {t("card.leftOf", { spent: usd(c.spent), cap: usd(c.cap) })}
          </p>
        ) : null}
        {c.spent !== null && !c.onePurchase ? <LimitBar spent={c.spent} cap={c.cap} /> : null}
        {c.state === "frozen" ? (
          <p className="mt-4 flex items-start gap-2 rounded-lg bg-wash p-3 text-body-sm">
            <Snowflake className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t("holder.frozen", { sharer })}
          </p>
        ) : null}
        {c.state === "stopped" || c.state === "stopping" || c.state === "ended" ? (
          <p className="mt-4 rounded-lg bg-paper p-3 text-body-sm">
            {c.state === "ended"
              ? t("card.ended.banner", { date: shortDate(c.endsAt) })
              : t("holder.stopped", { sharer })}
          </p>
        ) : null}
        {live ? (
          <div className="mt-5 flex flex-col gap-2">
            <CardDetails cardId={c.id} load={() => api.holderDetails(d.share.id)} />
            <p className="text-body-sm text-mute">{t("holder.details.note", { sharer })}</p>
          </div>
        ) : null}
      </section>

      <Panel className="flex flex-col gap-2">
        <p className="font-display text-[18px] leading-snug font-semibold tracking-[-0.02em] text-balance">
          {sentence(c)}
        </p>
        <p className="text-body-sm text-mute">{t("condition.card-not-yours", { sharer })}</p>
      </Panel>

      {live ? <TryPanel c={c} purchases={d.purchases} ops={ops} /> : null}

      <section aria-labelledby="purchases" className="flex flex-col gap-3">
        <SectionHead id="purchases" title={t("card.purchases.title")} />
        {d.purchases.length === 0 ? (
          <Panel>
            <p className="text-body-sm text-mute">{t("holder.purchases.empty")}</p>
          </Panel>
        ) : (
          <ul className="flex flex-col rounded-xl border border-rule bg-card py-1.5">
            {d.purchases.map((p) => (
              <PurchaseRow key={p.id} p={p} card={false} linked={false} />
            ))}
          </ul>
        )}
      </section>
      <TestNetworkChip mark />
    </div>
  )
}
