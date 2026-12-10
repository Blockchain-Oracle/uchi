import { askAgain } from "@uchi/services"
import { json, problem, sameOrigin } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { actor } from "@/lib/server/session"

/** Ask again after a refund or once it expired: the same address opens for another 72 h. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (!sameOrigin(req)) return problem(403, "origin")
  const { id } = await ctx.params
  const r = await askAgain(db(), id, await actor())
  if (!r) return problem(404, "link")
  return json(r)
}
