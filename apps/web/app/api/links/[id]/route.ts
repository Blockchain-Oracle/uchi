import { LinkId } from "@uchi/api"
import { viewLink } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { actor } from "@/lib/server/session"

/** A link as this browser may see it: anyone gets the masked view; the asker and the payer get the payment's side. */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await ctx.params
  if (!LinkId.safeParse(id).success) return problem(404, "link")
  const link = await viewLink(db(), id, await actor())
  if (!link) return problem(404, "link")
  return json({ link })
}
