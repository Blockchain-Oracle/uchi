import { markSticker } from "@uchi/services"
import { z } from "zod"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

const Mark = z.object({ what: z.enum(["written", "locked", "revoked"]) })

/** The owner's changes: written to a tag, locked, turned off. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const b = await body(req, Mark)
  if (b instanceof Response) return b
  const { id } = await ctx.params
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const s = await markSticker(db(), v.accountId, id, b.what)
  if (!s) return problem(404, "sticker")
  return json({ sticker: s })
}
