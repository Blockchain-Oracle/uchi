"use client"
/**
 * The card's words built from its numbers (flows/card.md): the limit's sentence, what is left, a decline's reason
 * with its values, and the one Face ID step that makes or stops a card.
 */
import type { CardDetailsAnswer, CardPreparedAnswer, CardView, PurchaseView } from "@uchi/api"
import { localeTag, t, tMaybe } from "@uchi/i18n"
import { api, type ShopAction, type TryKind } from "./client"
import { usd } from "./format"
import { signHash } from "./passkey"

/**
 * "8 Mar" (or "8 Mar 2027" in another year), kept on one line. A fixed locale, as every date here: the runtime's own
 * would write "Mar 8" on the server and "8 Mar" in the browser, and React refuses the page it hydrates (#418).
 */
export function shortDate(at: string | number | Date): string {
  const d = new Date(at)
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return new Intl.DateTimeFormat(localeTag(), {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  })
    .format(d)
    .replace(/ /g, "\u00a0")
}

export const periodWord = (p: CardView["period"]) => t(`card.period.${p}`)
export const kindName = (k: number) => tMaybe(`card.kind.${k}`) ?? String(k)
export const kindShort = (k: number) => tMaybe(`card.kindShort.${k}`) ?? kindName(k).toLowerCase()

/** "This card can spend up to $5.00 every 30 days, at most $2.00 a purchase, until 8 Mar." */
export function sentence(c: Pick<CardView, "cap" | "most" | "period" | "endsAt" | "onePurchase">) {
  return c.onePurchase
    ? t("card.sentence.one", { most: usd(c.most), date: shortDate(c.endsAt) })
    : t("card.sentence", {
        cap: usd(c.cap),
        period: periodWord(c.period),
        most: usd(c.most),
        date: shortDate(c.endsAt),
      })
}

/** "$3.75 left until 8 Jan · ends 8 Mar", from the chain's own numbers; a card that can't spend says why and when. */
export function leftLine(c: CardView): string {
  if (c.state === "stopped" || c.state === "stopping")
    return t("card.line.stopped", { date: shortDate(c.stoppedAt ?? c.endsAt) })
  if (c.state === "ended") return t("card.line.ended", { date: shortDate(c.endsAt) })
  if (c.state === "failed") return t("card.state.failed")
  const ends = t("card.ends", { date: shortDate(c.endsAt) })
  if (c.onePurchase) return `${t("card.one", { most: usd(c.most) })} · ${ends}`
  if (c.left === null || c.periodEndsAt === null) return ends
  return `${t("card.left", { left: usd(c.left), date: shortDate(c.periodEndsAt) })} · ${ends}`
}

const live = new Set<CardView["state"]>(["ready", "frozen"])
export const isLive = (c: CardView) => live.has(c.state)

export type FaceState = "frozen" | "making" | "stopped" | "ended" | "failed"

/** The face's state from the card's: frost when frozen, its state word in place of the mode chip once it can't spend. */
export const faceState = (c: CardView): FaceState | undefined =>
  c.state === "frozen"
    ? "frozen"
    : c.state === "making" || c.state === "signing"
      ? "making"
      : c.state === "stopped" || c.state === "stopping"
        ? "stopped"
        : c.state === "ended" || c.state === "failed"
          ? c.state
          : undefined

/** A decline in the product's words, its amounts and dates filled in from the refusal. */
export function declineText(p: Pick<PurchaseView, "declineReason" | "declineValues">): string {
  const line = declineLine(p)
  return `${t("pstatus.declined")}: ${line.charAt(0).toLowerCase()}${line.slice(1)}`
}

/** Why a purchase was declined, without the leading "Declined" (a refusal row already says it was refused). */
export function declineLine(p: Pick<PurchaseView, "declineReason" | "declineValues">): string {
  const v = p.declineValues ?? {}
  const reason = p.declineReason ?? "aevum-late"
  const values: Record<string, string> = {}
  for (const [k, raw] of Object.entries(v)) {
    if (k === "until" || k === "end") values.date = shortDate(Number(raw) * 1000)
    else if (k === "kind") values.kind = kindShort(Number(raw))
    else if (/^\d+$/.test(raw)) values[k] = usd(raw)
    else values[k] = raw
  }
  values.date ??= "—"
  return tMaybe(`decline.${reason}`, values) ?? t("decline.aevum-late")
}

export type SignOutcome =
  | { kind: "sent"; cardId: string }
  | { kind: "cancelled" }
  | { kind: "failed" }
  | { kind: "condition"; id: string; values: Record<string, string> }

/** One Face ID over a prepared card operation (make or stop), then sent; a closed prompt drops it. */
export async function signCardOperation(prepared: CardPreparedAnswer): Promise<SignOutcome> {
  if (prepared.kind === "condition") return prepared
  const s = await signHash(prepared)
  if (!s.ok) {
    void api.cardCancel(prepared.cardId).catch(() => undefined)
    return s.reason === "cancelled" ? { kind: "cancelled" } : { kind: "failed" }
  }
  const out = await api.cardSubmit(prepared.cardId, s.value).catch(() => null)
  if (!out) return { kind: "failed" }
  if (out.kind === "sent") return { kind: "sent", cardId: prepared.cardId }
  if (out.kind === "condition") return out as SignOutcome
  return { kind: "failed" }
}

/** Purchases still moving: their pages and the card follow them every couple of seconds. */
export const purchaseOpen = (p: PurchaseView) =>
  p.status === "deciding" || p.status === "held" || p.status === "paid_some_held"

/** What the panel calls: the owner's card routes, or (on `/c`) the holder's own. */
export type TryOps = {
  send: (kind: TryKind, cents?: number) => Promise<{ kind: string; issuerToken?: string }>
  byIssuer: (token: string) => Promise<PurchaseView>
  shop: (purchaseId: string, action: ShopAction) => Promise<{ kind: string }>
  refresh: () => Promise<void>
  /** Where a purchase opens (the holder's have no page of their own). */
  purchaseHref: ((id: string) => string) | null
}

/** Where a shared card's holder gets its details session (no Face ID: they have no account). */
export type DetailsLoad = () => Promise<CardDetailsAnswer>
export type Refresh = () => Promise<void>

/**
 * The person's own card for "Your card" (Home, the sidebar): an AI app's card is reached from its allowance and
 * the cards list, never shown as theirs. Live first.
 */
export function ownCard(cards: CardView[]) {
  const own = cards.filter((c) => !c.agentGrantId)
  return { mine: own.find(isLive) ?? own[0], count: own.length }
}
