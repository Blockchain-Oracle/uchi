import { card } from "@uchi/db"
import { cardView, purchaseViews } from "@uchi/services"
import { and, eq } from "drizzle-orm"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** One card of the account's, with its purchases. */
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
  const [view, purchases] = await Promise.all([cardView(c), purchaseViews(db(), v.accountId, c.id)])
  return json({ card: view, purchases })
}
