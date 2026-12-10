import type { CardAnswer } from "@uchi/api"
import { card } from "@uchi/db"
import {
  cardSubscriptions,
  cardView,
  limitHistory,
  owedOf,
  purchaseViews,
  shareOf,
} from "@uchi/services"
import { and, eq } from "drizzle-orm"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** One card of the account's, with its purchases, what the account owes and the card's earlier limits. */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await ctx.params
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const [c] = await db()
    .select()
    .from(card)
    .where(and(eq(card.id, id), eq(card.accountId, v.accountId)))
  if (!c) return problem(404, "card")
  const [view, purchases, owed, limits, share, subscriptions] = await Promise.all([
    cardView(c),
    purchaseViews(db(), v.accountId, c.id),
    owedOf(v.address),
    limitHistory(db(), c.id),
    shareOf(db(), c.id),
    cardSubscriptions(db(), v.accountId, c.id),
  ])
  return json({
    card: view,
    purchases,
    owed: owed.toString(),
    limits,
    share,
    subscriptions,
  } satisfies CardAnswer)
}
