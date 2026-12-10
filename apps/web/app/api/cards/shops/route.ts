import { CardShopStopRequest } from "@uchi/api"
import { setShopStopped } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Stop this shop on this card, or allow it again (A26): no Face ID, nothing on chain; the gateway reads it. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "card-shops", 20)) return problem(429, "slow-down")
  const b = await body(req, CardShopStopRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const r = await setShopStopped(db(), v, b.cardId, b.shop, b.stopped)
  if (r.kind === "missing") return problem(404, "card")
  return json(r)
}
