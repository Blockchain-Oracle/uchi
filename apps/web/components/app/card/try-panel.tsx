"use client"
import { useQueryClient } from "@tanstack/react-query"
import type { CardView, PurchaseView } from "@uchi/api"
import { CARD_TRY_PURCHASES } from "@uchi/config"
import { t } from "@uchi/i18n"
import { ArrowRight, FlaskConical } from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Panel } from "@/components/ui/panel"
import { useHref } from "@/lib/app/base"
import { declineText, type TryOps } from "@/lib/app/card"
import { ApiError, api, keys, type ShopAction, type TryKind } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { usd } from "@/lib/app/format"
import { PurchasePill } from "./purchase-row"

const UNITS_PER_CENT = 10_000n
const cents = (units: string | null) =>
  units === null ? null : Number(BigInt(units) / UNITS_PER_CENT)
const usdOfCents = (c: number) => usd(BigInt(c) * UNITS_PER_CENT)

type Chip = { key: string; label: string; kind: TryKind; cents?: number }

/** The chips (flows/card.md § Try the card): four everyday shops, one past the limit, one at a kind that's off. */
function chipsFor(c: CardView): Chip[] {
  const P = CARD_TRY_PURCHASES
  const left = cents(c.left) ?? cents(c.cap) ?? 0
  // one cent past what this period has left (past the most per purchase if that comes first: refused either way)
  const over = left + 1
  // a kind this card turned off, else gambling, which is always off
  const off: TryKind = c.shopKinds.includes(3) ? "casino" : "travel"
  return [
    {
      key: "groceries",
      label: t("try.groceries", { usd: usdOfCents(P.groceries.cents) }),
      kind: "groceries",
    },
    {
      key: "streaming",
      label: t("try.streaming", { usd: usdOfCents(P.streaming.cents) }),
      kind: "streaming",
    },
    { key: "dinner", label: t("try.dinner", { usd: usdOfCents(P.dinner.cents) }), kind: "dinner" },
    { key: "travel", label: t("try.travel", { usd: usdOfCents(P.travel.cents) }), kind: "travel" },
    { key: "over", label: t("try.over"), kind: "groceries", cents: over },
    { key: "off", label: t("try.off"), kind: off },
  ]
}

type Phase = { kind: "idle" } | { kind: "sending"; key: string } | { kind: "note"; text: string }

/**
 * Try the card (test network): a real test purchase through the card issuer's simulator, so the whole path runs —
 * the issuer asks Uchi, the hold is made on Aevum, then the issuer hears yes or no. Then be the shop.
 */

export function TryPanel({
  c,
  purchases,
  ops: given,
}: {
  c: CardView
  purchases: PurchaseView[]
  ops?: TryOps
}) {
  const href = useHref()
  const qc = useQueryClient()
  const ops: TryOps = given ?? {
    send: (kind, cents) => api.cardTry(c.id, kind, cents),
    byIssuer: (token) => api.purchaseByIssuer(token),
    shop: (id, action) => api.shop(id, action),
    refresh: async () => {
      await qc.invalidateQueries({ queryKey: keys.card(c.id) })
      await qc.invalidateQueries({ queryKey: keys.cards })
    },
    purchaseHref: (id) => href(`/purchases/${id}`),
  }
  const [phase, setPhase] = useState<Phase>({ kind: "idle" })
  const [activeId, setActiveId] = useState<string | null>(null)
  const [acting, setActing] = useState<ShopAction | null>(null)
  const live = c.state === "ready" || c.state === "frozen"
  // the purchase the shop's buttons act on: the one just tried, else the newest still open or paid
  const active =
    purchases.find((p) => p.id === activeId) ??
    purchases.find(
      (p) => p.status === "held" || p.status === "paid_some_held" || p.status === "paid",
    )

  async function send(chip: Chip) {
    setPhase({ kind: "sending", key: chip.key })
    try {
      const r = await ops.send(chip.kind, chip.cents)
      if (r.kind !== "sent" || !r.issuerToken) {
        setPhase({ kind: "note", text: t("try.failed") })
        return
      }
      // the issuer asked the gateway while that call ran; the purchase is saved by now, or the issuer declined alone
      let found: PurchaseView | null = null
      for (let i = 0; i < 12 && !found; i++) {
        found = await ops.byIssuer(r.issuerToken).catch(() => null)
        if (!found) await new Promise((ok) => setTimeout(ok, 600))
      }
      await ops.refresh()
      if (found) {
        setActiveId(found.id)
        setPhase({ kind: "idle" })
      } else {
        // the issuer answered without asking Uchi: a frozen card is declined there
        setPhase({
          kind: "note",
          text:
            c.state === "frozen"
              ? `${t("pstatus.declined")}: ${t("decline.card-frozen").toLowerCase()}`
              : t("try.failed"),
        })
      }
    } catch (e) {
      setPhase({
        kind: "note",
        text: e instanceof ApiError && e.status === 429 ? t("try.busy") : t("try.failed"),
      })
    }
  }

  async function act(action: ShopAction) {
    if (!active) return
    setActing(action)
    const r = await ops.shop(active.id, action).catch(() => null)
    setActing(null)
    setPhase({ kind: "note", text: r?.kind === "done" ? t("shop.sent") : t("try.failed") })
    await ops.refresh()
  }

  const chips = chipsFor(c)
  const sending = phase.kind === "sending"
  return (
    <Panel aria-labelledby="try" className="flex flex-col gap-4">
      {/* the steps below show the path (issuer → Aevum → answer), so the header is only its name */}
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-butter text-ink">
          <FlaskConical className="size-5" aria-hidden />
        </span>
        <h2 id="try" className="font-display text-section-title">
          {t("try.title")}
        </h2>
      </div>

      <div className="flex flex-wrap gap-2">
        {chips.map((chip) => (
          <Button
            key={chip.key}
            variant="quiet"
            size="sm"
            disabled={!live || sending}
            busy={phase.kind === "sending" && phase.key === chip.key}
            onClick={() => void send(chip)}
          >
            {chip.label}
          </Button>
        ))}
      </div>
      {!live ? <p className="text-body-sm text-mute">{t(`card.state.${c.state}`)}</p> : null}
      {sending ? (
        <p role="status" className="text-body-sm text-mute">
          {t("try.sending")}
        </p>
      ) : null}

      {active ? (
        <div className="flex flex-col gap-3 rounded-lg border border-rule bg-paper p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {ops.purchaseHref ? (
              <Link
                href={ops.purchaseHref(active.id)}
                className="group inline-flex min-w-0 items-center gap-1.5 font-semibold underline-offset-4 hover:underline"
              >
                <span className="truncate">
                  {active.shop} · {usd(active.status === "held" ? active.held : active.asked)}
                </span>
                <ArrowRight className="size-4 shrink-0" aria-hidden />
              </Link>
            ) : (
              <span className="min-w-0 truncate font-semibold">
                {active.shop} · {usd(active.status === "held" ? active.held : active.asked)}
              </span>
            )}
            <PurchasePill status={active.status} />
          </div>
          {active.status === "declined" ? (
            <p className="text-body-sm">{declineText(active)}</p>
          ) : null}
          {active.status === "held" ? (
            <>
              <p className="label text-mute">{t("shop.title")}</p>
              <div className="flex flex-wrap gap-2">
                {(["charge", "charge-less", "charge-more", "cancel"] as const).map((a) => (
                  <Button
                    key={a}
                    variant={a === "charge" ? "primary" : "secondary"}
                    size="sm"
                    disabled={acting !== null}
                    busy={acting === a}
                    onClick={() => void act(a)}
                  >
                    {t(SHOP_WORD[a])}
                  </Button>
                ))}
              </div>
            </>
          ) : null}
          {active.status === "paid" || active.status === "paid_some_held" ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={acting !== null}
                busy={acting === "refund"}
                onClick={() => void act("refund")}
              >
                {t("shop.refund")}
              </Button>
              {active.status === "paid_some_held" ? (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={acting !== null}
                  busy={acting === "expire"}
                  onClick={() => void act("expire")}
                >
                  {t("shop.expire")}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {phase.kind === "note" ? (
        <p role="status" className={cn("text-body-sm")}>
          {phase.text}
        </p>
      ) : null}
      {/* said once: before a purchase is under way, not under every state */}
      {phase.kind === "idle" && !active ? (
        <p className="text-body-sm text-mute">{t("card.testNote")}</p>
      ) : null}
    </Panel>
  )
}

const SHOP_WORD = {
  charge: "shop.charge",
  "charge-less": "shop.chargeLess",
  "charge-more": "shop.chargeMore",
  cancel: "shop.cancel",
  refund: "shop.refund",
  expire: "shop.expire",
} as const satisfies Record<ShopAction, string>
