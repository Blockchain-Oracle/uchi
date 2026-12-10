"use client"
import type { PurchaseStatus, PurchaseView } from "@uchi/api"
import { t } from "@uchi/i18n"
import {
  Ban,
  Car,
  Check,
  Clock3,
  Repeat,
  ShieldCheck,
  ShoppingBasket,
  Store,
  TriangleAlert,
  Undo2,
  UtensilsCrossed,
} from "lucide-react"
import Link from "next/link"
import { useHref } from "@/lib/app/base"
import { cn } from "@/lib/app/cn"
import { usd, when } from "@/lib/app/format"

type Tone = "held" | "wait" | "back" | "fail" | "done"
const TONE: Record<Tone, string> = {
  held: "bg-wash text-ink",
  wait: "bg-warning-surface text-warning",
  back: "bg-refund-surface text-refund",
  fail: "bg-danger-surface text-danger",
  done: "bg-delivered-surface text-delivered",
}
const OF: Record<PurchaseStatus, { tone: Tone; Icon: typeof Check; live?: boolean }> = {
  deciding: { tone: "held", Icon: Clock3, live: true },
  held: { tone: "held", Icon: ShieldCheck, live: true },
  paid_some_held: { tone: "held", Icon: ShieldCheck, live: true },
  paid: { tone: "done", Icon: Check },
  refunded: { tone: "back", Icon: Undo2 },
  reclaimed: { tone: "back", Icon: Undo2 },
  late_back: { tone: "back", Icon: Undo2 },
  owed: { tone: "wait", Icon: TriangleAlert },
  declined: { tone: "fail", Icon: Ban },
}

/** A purchase's state: icon and word, never colour alone; a moving one carries the orange dot. */
export function PurchasePill({
  status,
  className,
}: {
  status: PurchaseStatus
  className?: string
}) {
  const { tone, Icon, live } = OF[status]
  return (
    <span
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-full pr-3 pl-2.5 text-[13px] font-semibold whitespace-nowrap",
        TONE[tone],
        className,
      )}
    >
      {live ? (
        <span aria-hidden className="relative flex size-1.5">
          <span className="absolute inset-0 animate-ping rounded-full bg-live opacity-70 motion-reduce:animate-none" />
          <span className="relative size-1.5 rounded-full bg-live" />
        </span>
      ) : null}
      <Icon className="size-3.5" strokeWidth={2.5} aria-hidden />
      {t(`pstatus.${status}`)}
    </span>
  )
}

const KIND_ICON = [Repeat, ShoppingBasket, UtensilsCrossed, Car, Store] as const

/** The kind of shop's glyph on a white disc (shops have no logos here: the issuer's test shops are ours). */
export function ShopGlyph({ kind, className }: { kind: number; className?: string }) {
  const Icon = KIND_ICON[kind] ?? Store
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-11 shrink-0 place-items-center rounded-full border border-rule bg-card",
        className,
      )}
    >
      <Icon className="size-5" strokeWidth={2} />
    </span>
  )
}

/** The amount a purchase shows: what the shop charged once charged, else what is (or was) held or asked. */
export function purchaseAmount(p: PurchaseView): string {
  // a charge above the hold: the hold paid part, Uchi the rest (owed, or paid back since)
  if (p.status === "paid" || p.status === "owed")
    return (BigInt(p.captured) + BigInt(p.owed)).toString()
  if (p.status === "paid_some_held") return p.captured
  if (p.status === "held") return p.held
  return p.asked
}

/** A purchase in a list: the kind of shop, the shop, the card and time, the amount and the state. */
export function PurchaseRow({
  p,
  card = true,
  linked = true,
}: {
  p: PurchaseView
  card?: boolean
  /** A shared card's holder sees their purchases without a page of their own to open. */
  linked?: boolean
}) {
  const href = useHref()
  const row = "flex items-center gap-3 rounded-lg px-4 py-3.5 @lg:gap-4 @lg:px-5"
  const body = (
    <>
      <ShopGlyph kind={p.shopKind} />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-pretty max-sm:line-clamp-2 @lg:truncate">
          {p.by ? t("purchase.by", { name: p.by, shop: p.shop }) : p.shop}
        </span>
        <span className="block text-body-sm text-pretty text-mute @lg:truncate">
          {card ? `${t("home.recent.card", { name: p.cardName })} · ` : ""}
          <span className="whitespace-nowrap">{when(p.createdAt)}</span>
        </span>
        <PurchasePill status={p.status} className="mt-1.5 @lg:hidden" />
      </span>
      <span
        className={cn(
          "amount shrink-0 font-display text-[17px] font-semibold tracking-[-0.02em]",
          (p.status === "declined" || p.status === "late_back") && "text-mute line-through",
        )}
      >
        {usd(purchaseAmount(p))}
      </span>
      <PurchasePill status={p.status} className="w-[150px] justify-center @max-lg:hidden" />
    </>
  )
  return (
    <li className="@container">
      {linked ? (
        <Link
          href={href(`/purchases/${p.id}`)}
          className={cn(row, "transition-colors hover:bg-paper")}
        >
          {body}
        </Link>
      ) : (
        <div className={row}>{body}</div>
      )}
    </li>
  )
}
