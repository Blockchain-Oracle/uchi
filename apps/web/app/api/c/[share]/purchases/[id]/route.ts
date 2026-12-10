import { holderPurchase } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { held } from "../../held"

/** One of the holder's purchases, by its id or (`?issuer=1`) by the issuer's id, as the Try panel follows it. */
export async function GET(req: Request, ctx: { params: Promise<{ share: string; id: string }> }) {
  const h = await held(ctx)
  if (h instanceof Response) return h
  const { id } = await ctx.params
  const byIssuer = new URL(req.url).searchParams.get("issuer") === "1"
  const p = await holderPurchase(db(), h, byIssuer ? { issuerToken: id } : { id })
  return p ? json(p) : problem(404, "purchase")
}
