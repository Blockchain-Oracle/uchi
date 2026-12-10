/**
 * A card shared with someone at home (acceptance/S04.md D-S04-12; flows/card.md § A card for someone at home): the
 * owner makes a private link `/c/<code>` for "Mum"; the first browser to tap "Keep this card on this phone" holds it
 * (its device cookie, D-S04-1), any other gets `card-link-taken`. The holder is a principal of its own (pre-mortem
 * #10): it sees the card, what's left, its own purchases and Try the card, never the owner's balance, and can't
 * change anything. A new link or Stop sharing ends the old one.
 */
import { randomBytes } from "node:crypto"
import type { CardShareView, HolderView, OpenShareView, PurchaseView } from "@uchi/api"
import { CARD_SHARE_LIMITS } from "@uchi/config"
import type { ConditionId } from "@uchi/core"
import { card, cardShare, type Db, purchase, purchaseStep } from "@uchi/db"
import { and, desc, eq, gte, isNull, lte } from "drizzle-orm"
import type { Viewer } from "./auth.ts"
import {
  cardView,
  detailsFor,
  purchaseView,
  type ShopAction,
  shopOn,
  type TryPurchase,
  tryOnCard,
} from "./cards.ts"
import { newId, sha256Hex } from "./crypto.ts"
import type { Device } from "./device.ts"
import { queueCardNotice } from "./email-queue.ts"
import { notify, topics } from "./notify.ts"

type ShareRow = typeof cardShare.$inferSelect

const condition = (id: ConditionId, values: Record<string, string> = {}) => ({
  kind: "condition" as const,
  id,
  values,
})

const PERIOD: Record<number, "day" | "week" | "30d"> = {
  86400: "day",
  604800: "week",
  2592000: "30d",
}

function shareView(s: ShareRow): CardShareView {
  return {
    id: s.id,
    name: s.name,
    sharerName: s.sharerName,
    state: s.endedAt ? "ended" : s.claimedAt ? "held" : "sent",
    createdAt: s.createdAt.toISOString(),
    claimedAt: s.claimedAt?.toISOString() ?? null,
    endedAt: s.endedAt?.toISOString() ?? null,
  }
}

/** The card's share now, or its last one (the owner's card page). */
export async function shareOf(db: Db, cardId: string): Promise<CardShareView | null> {
  const [s] = await db
    .select()
    .from(cardShare)
    .where(eq(cardShare.cardId, cardId))
    .orderBy(desc(cardShare.createdAt))
    .limit(1)
  return s ? shareView(s) : null
}

const clean = (s: string) => s.trim().replace(/\s+/g, " ").slice(0, CARD_SHARE_LIMITS.nameMax)

/**
 * Share this card: a new private link for `name`. Any link the card had stops working (whoever held it no longer
 * can). The code is returned once, to the owner; only its hash is kept.
 */
export async function shareCard(
  db: Db,
  viewer: Viewer,
  cardId: string,
  input: { name: string; sharerName: string },
  now = Date.now(),
) {
  const [c] = await db
    .select()
    .from(card)
    .where(and(eq(card.id, cardId), eq(card.accountId, viewer.accountId)))
  if (!c) return null
  if (c.state !== "ready" && c.state !== "frozen") return condition("card-not-live")
  const name = clean(input.name)
  const sharerName = clean(input.sharerName)
  if (!name || !sharerName) return null
  const code = randomBytes(32).toString("base64url")
  const id = newId("sh")
  await db.transaction(async (tx) => {
    await tx
      .update(cardShare)
      .set({ endedAt: new Date(now) })
      .where(and(eq(cardShare.cardId, c.id), isNull(cardShare.endedAt)))
    await tx
      .insert(cardShare)
      .values({ id, cardId: c.id, name, sharerName, codeHash: sha256Hex(code) })
    await queueCardNotice(tx, c.accountId, c.id, "shared", id, { holder: name })
    await notify(tx, topics.account(c.accountId))
  })
  const [s] = await db.select().from(cardShare).where(eq(cardShare.id, id))
  return s ? { kind: "shared" as const, share: shareView(s), code } : null
}

/** Stop sharing: the link and whoever holds the card through it can no longer use it. */
export async function stopSharing(db: Db, viewer: Viewer, cardId: string, now = Date.now()) {
  const [c] = await db
    .select({ id: card.id, accountId: card.accountId })
    .from(card)
    .where(and(eq(card.id, cardId), eq(card.accountId, viewer.accountId)))
  if (!c) return false
  await db
    .update(cardShare)
    .set({ endedAt: new Date(now) })
    .where(and(eq(cardShare.cardId, c.id), isNull(cardShare.endedAt)))
  await notify(db, topics.account(c.accountId))
  return true
}

const CODE = /^[A-Za-z0-9_-]{43}$/

async function byCode(db: Db, code: string) {
  if (!CODE.test(code)) return null
  const [row] = await db
    .select({ s: cardShare, c: card })
    .from(cardShare)
    .innerJoin(card, eq(card.id, cardShare.cardId))
    .where(eq(cardShare.codeHash, sha256Hex(code)))
  return row ?? null
}

/** What `/c/<code>` shows before any tap: opening it binds nothing (link previews fetch it; pre-mortem #9). */
export async function openShare(
  db: Db,
  code: string,
  device: Device | null,
): Promise<OpenShareView | null> {
  const row = await byCode(db, code)
  if (!row) return null
  const { s, c } = row
  const state =
    s.endedAt || c.state === "stopped" || c.state === "ended" || c.state === "failed"
      ? "ended"
      : s.holderDeviceId === null
        ? "open"
        : device && s.holderDeviceId === device.id
          ? "mine"
          : "taken"
  return {
    state,
    shareId: state === "mine" ? s.id : null,
    name: s.name,
    sharerName: s.sharerName,
    card: {
      name: c.name,
      last4: state === "mine" ? c.last4 : null,
      state: c.state,
      cap: c.capPerPeriod.toString(),
      period: PERIOD[c.period] ?? "30d",
    },
  }
}

/**
 * "Keep this card on this phone": one transaction, one winner. The winner tapping again is fine; anyone else gets
 * `card-link-taken`, and an ended link `card-link-ended`.
 */
export async function claimShare(db: Db, code: string, device: Device, now = Date.now()) {
  const row = await byCode(db, code)
  if (!row) return null
  const { s, c } = row
  if (s.endedAt || c.state === "stopped" || c.state === "ended")
    return condition("card-link-ended", { sharer: s.sharerName })
  if (s.holderDeviceId === device.id) return { kind: "held" as const, shareId: s.id }
  const [won] = await db
    .update(cardShare)
    .set({ holderDeviceId: device.id, claimedAt: new Date(now) })
    .where(and(eq(cardShare.id, s.id), isNull(cardShare.holderDeviceId), isNull(cardShare.endedAt)))
    .returning({ id: cardShare.id })
  if (!won) {
    const [again] = await db.select().from(cardShare).where(eq(cardShare.id, s.id))
    return again?.holderDeviceId === device.id
      ? { kind: "held" as const, shareId: s.id }
      : condition("card-link-taken", { sharer: s.sharerName })
  }
  await queueCardNotice(db, c.accountId, c.id, "opened", s.id, { holder: s.name })
  await notify(db, topics.account(c.accountId))
  return { kind: "held" as const, shareId: s.id }
}

/** The share this browser holds (every holder route starts here), with its card. */
export async function heldShare(db: Db, shareId: string, device: Device | null) {
  if (!device || !/^[A-Za-z0-9_-]{6,40}$/.test(shareId)) return null
  const [row] = await db
    .select({ s: cardShare, c: card })
    .from(cardShare)
    .innerJoin(card, eq(card.id, cardShare.cardId))
    .where(
      and(
        eq(cardShare.id, shareId),
        eq(cardShare.holderDeviceId, device.id),
        isNull(cardShare.endedAt),
      ),
    )
  return row?.s.claimedAt ? row : null
}

type Held = NonNullable<Awaited<ReturnType<typeof heldShare>>>

/**
 * Declines as the holder reads them (pre-mortem #10): never the owner's balance or debt, always who to ask. Every
 * other reason is about the card itself (its limit, its shops, frozen) and reads the same.
 */
const HOLDER_REASON: Record<string, string> = {
  "not-enough-dollars": "card-holder-short",
  "card-stopped": "card-holder-stopped",
  "owed-open": "card-holder-owed",
}

function forHolder(p: PurchaseView, sharer: string): PurchaseView {
  const reason = p.declineReason ? HOLDER_REASON[p.declineReason] : undefined
  return reason ? { ...p, declineReason: reason, declineValues: { sharer } } : p
}

/** Purchases made while this holder has had the card, newest first. */
async function heldPurchases(db: Db, h: Held, limit = 50): Promise<PurchaseView[]> {
  const from = h.s.claimedAt ?? new Date()
  const rows = await db
    .select()
    .from(purchase)
    .where(
      and(
        eq(purchase.cardId, h.c.id),
        gte(purchase.createdAt, from),
        ...(h.s.endedAt ? [lte(purchase.createdAt, h.s.endedAt)] : []),
      ),
    )
    .orderBy(desc(purchase.createdAt))
    .limit(limit)
  const out: PurchaseView[] = []
  for (const p of rows) {
    const steps = await db.select().from(purchaseStep).where(eq(purchaseStep.purchaseId, p.id))
    out.push(forHolder(purchaseView(p, h.c, steps), h.s.sharerName))
  }
  return out
}

export async function holderView(db: Db, h: Held): Promise<HolderView> {
  return {
    share: {
      id: h.s.id,
      name: h.s.name,
      sharerName: h.s.sharerName,
      claimedAt: (h.s.claimedAt ?? h.s.createdAt).toISOString(),
    },
    card: await cardView(h.c),
    purchases: await heldPurchases(db, h),
  }
}

/** Try the card, as its holder. */
export const holderTry = (h: Held, input: { kind: TryPurchase; cents?: number }) =>
  tryOnCard(h.c, input)

/** One of the holder's purchases: by its id, or by the issuer's id (the Try panel follows its purchase by it). */
export async function holderPurchase(
  db: Db,
  h: Held,
  by: { id: string } | { issuerToken: string },
): Promise<PurchaseView | null> {
  const [p] = await db
    .select()
    .from(purchase)
    .where(
      and(
        eq(purchase.cardId, h.c.id),
        gte(purchase.createdAt, h.s.claimedAt ?? new Date()),
        "id" in by ? eq(purchase.id, by.id) : eq(purchase.issuerToken, by.issuerToken),
      ),
    )
  if (!p) return null
  const steps = await db.select().from(purchaseStep).where(eq(purchaseStep.purchaseId, p.id))
  return forHolder(purchaseView(p, h.c, steps), h.s.sharerName)
}

/** Be the shop on one of the holder's own purchases. */
export async function holderShop(db: Db, h: Held, purchaseId: string, action: ShopAction) {
  const [p] = await db
    .select()
    .from(purchase)
    .where(
      and(
        eq(purchase.id, purchaseId),
        eq(purchase.cardId, h.c.id),
        gte(purchase.createdAt, h.s.claimedAt ?? new Date()),
      ),
    )
  return p ? shopOn(db, { p, c: h.c }, action) : { kind: "missing" as const }
}

/** Show details, as the holder (after a tap on their own page; the owner gets the security email). */
export const holderDetails = (db: Db, h: Held) => detailsFor(db, h.c, h.s.name)

/** Anything that would change the card, from the holder: never (`card-not-yours`). */
export const holderMayNotChange = (h: Held) =>
  condition("card-not-yours", { sharer: h.s.sharerName })
