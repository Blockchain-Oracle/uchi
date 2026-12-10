/**
 * Card subscriptions and Stop this shop (A26, acceptance/S06b.md D-S06b-11, C20). A subscription is a shop that
 * charged the same card at least twice with a gap inside `SUBSCRIPTION_GAP_MS` (about a month; on the test network
 * from a minute, so two real simulator purchases a few minutes apart show it; nothing is invented). Stopping a shop
 * writes a `card_shop_block` row the card gateway reads before any hold, so the next purchase there declines with
 * its reason, listed like any decline.
 */
import type { SubscriptionView } from "@uchi/api"
import { SUBSCRIPTION_GAP_MS, TEST_SUBSCRIPTION_GAP_MS } from "@uchi/config"
import { shopKeyOf } from "@uchi/core"
import { card, cardShopBlock, type Db, purchase } from "@uchi/db"
import { and, desc, eq, gte } from "drizzle-orm"
import type { Viewer } from "./auth.ts"
import { lithicEnv } from "./cards.ts"

const LOOK_BACK_MS = 120 * 24 * 3600_000
/** Charges that went through: a hold the issuer approved, whatever happened to it after. */
const NOT_CHARGES = ["deciding", "declined", "late_back"] as const

export const subscriptionGap = () =>
  lithicEnv() === "sandbox" ? TEST_SUBSCRIPTION_GAP_MS : SUBSCRIPTION_GAP_MS

/** The repeat shops on one card, and the shops stopped on it, newest first. */
export async function cardSubscriptions(
  db: Db,
  accountId: string,
  cardId: string,
  now = Date.now(),
): Promise<SubscriptionView[]> {
  const [rows, blocks] = await Promise.all([
    db
      .select({
        shop: purchase.shop,
        shopKind: purchase.shopKind,
        status: purchase.status,
        asked: purchase.asked,
        captured: purchase.captured,
        declineReason: purchase.declineReason,
        createdAt: purchase.createdAt,
      })
      .from(purchase)
      .where(
        and(
          eq(purchase.accountId, accountId),
          eq(purchase.cardId, cardId),
          gte(purchase.createdAt, new Date(now - LOOK_BACK_MS)),
        ),
      )
      .orderBy(desc(purchase.createdAt))
      .limit(500),
    db.select().from(cardShopBlock).where(eq(cardShopBlock.cardId, cardId)),
  ])
  const gap = subscriptionGap()
  const byShop = new Map<string, typeof rows>()
  for (const r of rows) {
    const k = shopKeyOf(r.shop)
    byShop.set(k, [...(byShop.get(k) ?? []), r])
  }
  const stopped = new Map(blocks.map((b) => [b.shopKey, b]))
  const out: SubscriptionView[] = []
  for (const key of new Set([...byShop.keys(), ...stopped.keys()])) {
    const all = byShop.get(key) ?? []
    // newest first
    const charges = all.filter((r) => !(NOT_CHARGES as readonly string[]).includes(r.status))
    const gaps = charges
      .slice(0, -1)
      .map((r, i) => r.createdAt.getTime() - (charges[i + 1]?.createdAt.getTime() ?? 0))
    const repeat = gaps.some((g) => g >= gap.min && g <= gap.max)
    const block = stopped.get(key)
    if (!repeat && !block) continue
    const last = charges[0]
    const lastGap = gaps.find((g) => g >= gap.min && g <= gap.max)
    out.push({
      cardId,
      shop: block?.shop ?? last?.shop ?? key,
      shopKey: key,
      shopKind: last?.shopKind ?? all[0]?.shopKind ?? 0,
      charges: charges.length,
      lastAt: last?.createdAt.toISOString() ?? null,
      lastUsd: last ? (last.captured > 0n ? last.captured : last.asked).toString() : null,
      nextAt:
        last && lastGap && !block
          ? new Date(last.createdAt.getTime() + lastGap).toISOString()
          : null,
      stoppedAt: block?.createdAt.toISOString() ?? null,
      declinedSince: block
        ? all.filter(
            (r) =>
              r.declineReason === "shop-stopped" &&
              r.createdAt.getTime() >= block.createdAt.getTime(),
          ).length
        : 0,
    })
  }
  return out.sort((a, b) =>
    (b.lastAt ?? b.stoppedAt ?? "").localeCompare(a.lastAt ?? a.stoppedAt ?? ""),
  )
}

/** Stop a shop on one of the account's cards, or allow it again. Nothing on chain: the gateway reads the row. */
export async function setShopStopped(
  db: Db,
  viewer: Viewer,
  cardId: string,
  shop: string,
  stopped: boolean,
): Promise<{ kind: "done"; stopped: boolean } | { kind: "missing" }> {
  const [c] = await db
    .select({ id: card.id })
    .from(card)
    .where(and(eq(card.id, cardId), eq(card.accountId, viewer.accountId)))
    .limit(1)
  if (!c) return { kind: "missing" }
  const shopKey = shopKeyOf(shop)
  if (stopped)
    await db
      .insert(cardShopBlock)
      .values({ cardId, shopKey, shop: shop.trim().slice(0, 80) })
      .onConflictDoNothing()
  else
    await db
      .delete(cardShopBlock)
      .where(and(eq(cardShopBlock.cardId, cardId), eq(cardShopBlock.shopKey, shopKey)))
  return { kind: "done", stopped }
}

/** Every repeat shop across the account's cards (Cards place). */
export async function accountSubscriptions(
  db: Db,
  accountId: string,
  now = Date.now(),
): Promise<SubscriptionView[]> {
  const cards = await db.select({ id: card.id }).from(card).where(eq(card.accountId, accountId))
  if (cards.length === 0) return []
  const lists = await Promise.all(cards.map((c) => cardSubscriptions(db, accountId, c.id, now)))
  return lists.flat()
}
