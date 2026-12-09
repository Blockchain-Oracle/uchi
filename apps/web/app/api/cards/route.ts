import { cardViews, purchaseViews } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** The account's cards (with this period's numbers from the chain) and their latest purchases. */
export async function GET(): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const [cards, purchases] = await Promise.all([
    cardViews(db(), v.accountId),
    purchaseViews(db(), v.accountId),
  ])
  return json({ cards, purchases })
}
