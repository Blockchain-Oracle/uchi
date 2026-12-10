import { ShopActionRequest } from "@uchi/api"
import { actAsShop } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Be the shop on a test purchase: charge, charge less, add a tip, cancel or refund; or let the issuer's rest run out. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "card-shop", 12)) return problem(429, "slow-down")
  const b = await body(req, ShopActionRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const r = await actAsShop(db(), v, b.purchaseId, b.action).catch((e: unknown) => {
    console.error("shop", e instanceof Error ? e.message : e)
    return { kind: "issuer-down" as const }
  })
  return json(r)
}
