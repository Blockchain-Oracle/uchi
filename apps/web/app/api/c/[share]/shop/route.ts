import { ShopActionRequest } from "@uchi/api"
import { holderShop } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { held } from "../held"

/** Be the shop on one of the holder's own test purchases. */
export async function POST(req: Request, ctx: { params: Promise<{ share: string }> }) {
  if (limited(req, "holder-shop", 12)) return problem(429, "slow-down")
  const b = await body(req, ShopActionRequest)
  if (b instanceof Response) return b
  const h = await held(ctx)
  if (h instanceof Response) return h
  const r = await holderShop(db(), h, b.purchaseId, b.action).catch((e: unknown) => {
    console.error("holder shop", e instanceof Error ? e.message : e)
    return { kind: "issuer-down" as const }
  })
  return json(r)
}
