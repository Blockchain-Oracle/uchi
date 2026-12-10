import { cancelLink } from "@uchi/services"
import { json, problem, sameOrigin } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { actor } from "@/lib/server/session"

/** Cancel: nothing was paid, and nobody can pay it now. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (!sameOrigin(req)) return problem(403, "origin")
  const { id } = await ctx.params
  const r = await cancelLink(db(), id, await actor())
  if (!r) return problem(404, "link")
  return json(r)
}
