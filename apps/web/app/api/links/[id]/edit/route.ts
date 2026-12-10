import { EditLinkRequest } from "@uchi/api"
import { editLink } from "@uchi/services"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { actor } from "@/lib/server/session"

/** Edit before anyone pays: a new link replaces this one (D-S04-2). */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const b = await body(req, EditLinkRequest)
  if (b instanceof Response) return b
  const { id } = await ctx.params
  const r = await editLink(db(), id, await actor(), b)
  if (!r) return problem(404, "link")
  if (r.kind === "invalid") return problem(400, "invalid", { field: r.field })
  return json(r)
}
