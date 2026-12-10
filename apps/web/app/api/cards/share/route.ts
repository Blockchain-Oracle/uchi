import { ShareCardRequest } from "@uchi/api"
import { shareCard } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/**
 * Share this card (acceptance/S04.md D-S04-12): a new private link `/c/<code>` for someone at home. Any link the card
 * had stops working. The code comes back once, here; only its hash is kept.
 */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "card-share", 6)) return problem(429, "slow-down")
  const b = await body(req, ShareCardRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const r = await shareCard(db(), v, b.cardId, b)
  if (!r) return problem(404, "card")
  return json(r)
}
