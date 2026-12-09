import { purchaseFor } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** One purchase of the account's, by its id or (`?issuer=1`) by the issuer's id for it (the Try panel's). */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await ctx.params
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const byIssuer = new URL(req.url).searchParams.get("issuer") === "1"
  const p = await purchaseFor(db(), v.accountId, byIssuer ? { issuerToken: id } : { id })
  if (!p) return problem(404, "purchase")
  return json(p)
}
