"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { PurchaseView } from "@uchi/api"
import { AEVUM_EXPLORER_URL } from "@uchi/config"
import { t, tMaybe } from "@uchi/i18n"
import { ArrowLeft, ArrowUpRight, Check, Undo2, X } from "lucide-react"
import Link from "next/link"
import { useEffect, useState } from "react"
import { useMe } from "@/components/app/providers"
import { PushOffer } from "@/components/app/push-offer"
import { Last4 } from "@/components/ui/bill-line"
import { Button, ButtonLink } from "@/components/ui/button"
import { Panel, Skeleton } from "@/components/ui/panel"
import { ClockChip, Field, Tear } from "@/components/ui/stub"
import { useHref } from "@/lib/app/base"
import { declineText, purchaseOpen, shortDate } from "@/lib/app/card"
import { api, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { clock, countdown, dateTime, usd } from "@/lib/app/format"
import { useHydrated } from "@/lib/app/hydrated"
import { PayOwed } from "./pay-owed"
import { PurchasePill, ShopGlyph } from "./purchase-row"

const big = (s: string) => BigInt(s)

/** The big line and the one under it, from the purchase's state (flows/card.md § One purchase). */
function headline(p: PurchaseView): { line: string; sub: string | null } {
  const shop = p.shop
  const until = p.expiresAt ? shortDate(p.expiresAt) : "—"
  switch (p.status) {
    case "deciding":
      return { line: t("purchase.line.deciding"), sub: null }
    case "held":
      return {
        line: t("purchase.line.held", { usd: usd(p.held), shop }),
        sub: t("purchase.sub.held", { date: until }),
      }
    case "paid":
      // a charge above the hold that was paid back counts whole
      return {
        line: t("purchase.line.paid", { usd: usd(big(p.captured) + big(p.owed)), shop }),
        sub: null,
      }
    case "paid_some_held": {
      const rest = big(p.held) - big(p.captured) - big(p.returned)
      return {
        line: t("purchase.line.paid_some_held", { paid: usd(p.captured), shop }),
        sub: t("purchase.sub.paid_some_held", { rest: usd(rest > 0n ? rest : 0n), date: until }),
      }
    }
    case "refunded":
      return big(p.refunded) > 0n
        ? {
            line: t("purchase.line.refunded", { usd: usd(p.refunded) }),
            sub: t("purchase.sub.refunded.after", { shop, usd: usd(p.refunded) }),
          }
        : {
            line: t("purchase.line.refunded", { usd: usd(p.returned) }),
            sub: t("purchase.sub.refunded.cancelled", { shop }),
          }
    case "reclaimed":
      return { line: t("purchase.line.reclaimed", { usd: usd(p.returned) }), sub: null }
    case "owed":
      return {
        line: t("purchase.line.owed", { owed: usd(p.owed) }),
        sub: t("purchase.sub.owed", {
          shop,
          charged: usd(big(p.captured) + big(p.owed)),
          held: usd(p.held),
          owed: usd(p.owed),
        }),
      }
    case "declined":
      return { line: t("purchase.line.declined", { shop }), sub: declineText(p) }
    case "late_back":
      return {
        line: t("purchase.line.late_back"),
        sub: t("purchase.sub.late_back", { usd: usd(p.held) }),
      }
  }
}

type Step = {
  key: string
  label: string
  at: string | null
  tx: string | null
  tone: "done" | "back" | "fail" | "live"
  note?: string
}

function stepsOf(p: PurchaseView): Step[] {
  if (p.status === "declined") {
    return [
      {
        key: "refused",
        // refused by Aevum only when a transaction says so; a stopped shop or a frozen card is decided before any hold
        label: t(p.refusalTx ? "purchase.step.refused" : "purchase.step.declined"),
        at: p.endedAt ?? p.createdAt,
        tx: p.refusalTx,
        tone: "fail",
      },
    ]
  }
  const steps: Step[] = []
  if (p.holdTx || p.status !== "deciding")
    steps.push({
      key: "held",
      label: t("purchase.step.held", { usd: usd(p.held) }),
      at: p.createdAt,
      tx: p.holdTx,
      tone: "done",
      ...(p.decidedMs
        ? { note: t("purchase.approvedIn", { s: (p.decidedMs / 1000).toFixed(1) }) }
        : {}),
    })
  for (const s of p.steps) {
    const label = tMaybe(`purchase.step.${s.kind}`, { usd: usd(s.amount) })
    if (!label) continue
    const back = s.kind !== "capture" && s.kind !== "owed" && s.kind !== "owed_paid"
    steps.push({
      key: `${s.kind}-${s.tx ?? s.at ?? s.amount}`,
      label,
      at: s.at,
      tx: s.tx,
      tone: s.at ? (back ? "back" : "done") : "live",
    })
  }
  if (purchaseOpen(p) && p.status !== "deciding")
    steps.push({
      key: "waiting",
      label: t("purchase.step.waiting"),
      at: null,
      tx: null,
      tone: "live",
    })
  return steps
}

/** Where a decline's fix goes: the card (its limit, freeze, a new card), or Home to add money. */
function fixFor(p: PurchaseView, href: (p: string) => string) {
  const r = p.declineReason ?? ""
  // a card that can no longer spend can't change its limit or kinds: its fix is a new card
  if (!["ready", "frozen"].includes(p.cardState) && r !== "not-enough-dollars")
    return { label: t("card.getNew"), to: href("/card?new=1") }
  const label = tMaybe(`decline.fix.${r}`)
  if (!label) return null
  const change = ["card-limit-reached", "over-per-purchase", "shop-kind-off"].includes(r)
  return {
    label,
    to:
      r === "not-enough-dollars"
        ? href("/")
        : href(`/card/${p.cardId}${change ? "?change=1" : r === "shop-stopped" ? "#shops" : ""}`),
  }
}

/** A purchase (`/app/purchases/[id]`): its state, what is held and why, every step with its transaction. */
export function PurchasePage({ id }: { id: string }) {
  const href = useHref()
  const qc = useQueryClient()
  const me = useMe().data
  const hydrated = useHydrated()
  const q = useQuery({
    queryKey: keys.purchase(id),
    queryFn: () => api.purchase(id),
    enabled: me?.signedIn === true,
    retry: false,
    refetchInterval: (query) =>
      query.state.data && purchaseOpen(query.state.data) ? 2_500 : false,
  })
  // what the account owes is on chain per account, not per purchase: the card's answer carries it
  const cardId = q.data?.cardId ?? ""
  const owedQ = useQuery({
    queryKey: keys.card(cardId),
    queryFn: () => api.card(cardId),
    enabled: q.data?.status === "owed",
  })
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [])
  const [taking, setTaking] = useState(false)
  const [takeNote, setTakeNote] = useState<string | null>(null)

  if (me && !me.signedIn)
    return (
      <Panel className="mt-6 text-center">
        <p className="font-display text-[20px] font-semibold">{t("card.signedOut")}</p>
        <ButtonLink
          className="mt-4"
          href={`${href("/sign-in")}?next=${encodeURIComponent(`/purchases/${id}`)}`}
        >
          {t("condition.session-expired.fix")}
        </ButtonLink>
      </Panel>
    )
  if (!me || q.isPending)
    return (
      <div className="flex w-full flex-col gap-4">
        <Skeleton className="h-11 w-40" />
        <Skeleton className="h-56 rounded-xl" />
      </div>
    )
  const p = q.data
  if (q.isError || !p)
    return (
      <Panel className="mt-6 text-center">
        <p className="font-display text-[20px] font-semibold">{t("purchase.notFound")}</p>
        <ButtonLink className="mt-4" href={href("/card")} variant="secondary">
          {t("card.back")}
        </ButtonLink>
      </Panel>
    )

  const { line, sub } = headline(p)
  const expires = p.expiresAt ? new Date(p.expiresAt).getTime() : null
  const holding = p.status === "held" || p.status === "paid_some_held"
  const mayTakeBack = holding && expires !== null && now > expires
  const margin = big(p.held) - big(p.asked)
  const fix = p.status === "declined" ? fixFor(p, href) : null

  async function takeBack() {
    setTaking(true)
    const r = await api.purchaseReclaim(p?.id ?? id).catch(() => null)
    setTaking(false)
    setTakeNote(r?.kind === "started" ? t("purchase.takeBack.started") : t("try.failed"))
    await qc.invalidateQueries({ queryKey: keys.purchase(id) })
  }

  return (
    <div className="flex w-full max-w-[720px] flex-col gap-4">
      <header className="flex items-center gap-3">
        <Link
          href={href(`/card/${p.cardId}`)}
          aria-label={t("card.back")}
          className="grid size-11 shrink-0 place-items-center rounded-full border border-rule bg-card transition-colors hover:bg-wash"
        >
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <p className="label text-mute">
          {t("purchase.title")} · {hydrated ? dateTime(p.createdAt) : "—"}
        </p>
      </header>

      <section aria-live="polite" className="rounded-xl border border-rule bg-card p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <PurchasePill status={p.status} />
          {holding && expires && now < expires ? (
            <ClockChip>{t("purchase.clock", { left: countdown(expires, now) })}</ClockChip>
          ) : null}
        </div>
        <div className="mt-4 flex items-center gap-3">
          <ShopGlyph kind={p.shopKind} />
          <p className="min-w-0 font-display text-[26px] leading-[1.15] font-semibold tracking-[-0.035em] sm:text-[30px]">
            {line}
          </p>
        </div>
        {sub ? <p className="mt-2 text-body-md text-mute">{sub}</p> : null}
        {margin > 0n && p.status !== "declined" && p.status !== "late_back" ? (
          <p className="mt-3 rounded-lg bg-paper p-3 text-body-sm">
            {t("purchase.margin", {
              held: usd(p.held),
              asked: usd(p.asked),
              margin: usd(margin),
            })}
          </p>
        ) : null}
        {p.status === "owed" && owedQ.data && BigInt(owedQ.data.owed) > 0n ? (
          <div className="mt-4">
            <PayOwed cardId={p.cardId} owed={owedQ.data.owed} />
          </div>
        ) : null}
        {fix ? (
          <div className="mt-4">
            <ButtonLink href={fix.to} size="sm">
              {fix.label}
            </ButtonLink>
          </div>
        ) : null}
        {mayTakeBack ? (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button onClick={() => void takeBack()} busy={taking} aria-busy={taking}>
              {t("purchase.takeBack")}
            </Button>
            {takeNote ? <span className="text-body-sm text-mute">{takeNote}</span> : null}
          </div>
        ) : null}

        <Tear />
        <ol className="flex flex-col">
          {stepsOf(p).map((s, i, all) => (
            <li key={s.key} className="relative flex gap-4 pb-6 last:pb-0">
              {i < all.length - 1 ? (
                <span
                  aria-hidden
                  className={cn(
                    "absolute top-8 bottom-0 left-[15px] w-0.5 rounded-full",
                    s.tone === "done" ? "bg-ink" : s.tone === "back" ? "bg-refund/40" : "bg-rule",
                  )}
                />
              ) : null}
              <Dot tone={s.tone} />
              <div className="min-w-0 flex-1 pt-1">
                <p
                  className={cn(
                    "text-[15px] font-semibold",
                    s.tone === "live" && "font-medium text-mute",
                  )}
                >
                  {s.label}
                </p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-body-sm text-mute">
                  {s.at ? (
                    <span className="font-mono text-[12px] tabular-nums">
                      {hydrated ? clock(s.at) : "—"}
                    </span>
                  ) : null}
                  {s.note ? <span>{s.note}</span> : null}
                  {s.tx ? (
                    <a
                      href={`${AEVUM_EXPLORER_URL}/tx/${s.tx}`}
                      target="_blank"
                      rel="noreferrer"
                      className="hit-44 inline-flex items-center gap-0.5 text-[13px] font-semibold text-ink underline-offset-4 hover:underline"
                    >
                      {t("purchase.step.link")}
                      <ArrowUpRight className="size-3.5" aria-hidden />
                      <span className="sr-only">{t("app.newTab")}</span>
                    </a>
                  ) : null}
                </p>
              </div>
            </li>
          ))}
        </ol>

        <Tear />
        <dl className="grid grid-cols-2 gap-x-4 gap-y-4">
          <Field label={t("purchase.card")}>
            <Link href={href(`/card/${p.cardId}`)} className="underline-offset-4 hover:underline">
              {p.cardName}
              {p.last4 ? <Last4 n={p.last4} className="ml-1 text-mute" /> : null}
            </Link>
          </Field>
          <Field label={t("purchase.when")} align="right">
            <span className="whitespace-nowrap">{hydrated ? dateTime(p.createdAt) : "—"}</span>
          </Field>
          <Field label={t("purchase.issuerId")}>
            <span className="font-mono text-[13px]">…{p.issuerRef}</span>
          </Field>
          {p.expiresAt && p.holdTx && purchaseOpen(p) ? (
            <Field label={t("purchase.hold")} align="right">
              {shortDate(p.expiresAt)}
            </Field>
          ) : null}
        </dl>
      </section>

      {p.status !== "declined" ? <PushOffer what="purchase" /> : null}

      {/* the page's next step: back to the card it was made with */}
      <ButtonLink href={href(`/card/${p.cardId}`)} variant="secondary" className="w-fit">
        <ArrowLeft className="size-4" aria-hidden />
        {t("purchase.toCard", { name: p.cardName })}
        {p.last4 ? <Last4 n={p.last4} className="text-mute" /> : null}
      </ButtonLink>
    </div>
  )
}

function Dot({ tone }: { tone: Step["tone"] }) {
  const base = "relative z-10 grid size-8 shrink-0 place-items-center rounded-full"
  if (tone === "done")
    return (
      <span className={cn(base, "bg-ink text-on-ink")}>
        <Check className="size-4" strokeWidth={3} aria-hidden />
      </span>
    )
  if (tone === "back")
    return (
      <span className={cn(base, "bg-refund-surface text-refund")}>
        <Undo2 className="size-4" strokeWidth={2.5} aria-hidden />
      </span>
    )
  if (tone === "fail")
    return (
      <span className={cn(base, "bg-danger-surface text-danger")}>
        <X className="size-4" strokeWidth={3} aria-hidden />
      </span>
    )
  return (
    <span className={cn(base, "bg-card ring-1 ring-rule")}>
      <span className="absolute inset-1.5 animate-ping rounded-full bg-live/40 motion-reduce:animate-none" />
      <span className="size-2.5 rounded-full bg-live" />
    </span>
  )
}
