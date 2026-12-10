import { reportSticker } from "@uchi/services"
import { json, limited, problem, sameOrigin } from "@/lib/server/api"
import { db } from "@/lib/server/db"

/** Report this sticker: flagged for review and the operator told; it keeps working (D-S04-9). */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (!sameOrigin(req)) return problem(403, "origin")
  if (limited(req, "report", 3)) return problem(429, "slow-down")
  const { id } = await ctx.params
  if (!(await reportSticker(db(), id))) return problem(404, "sticker")
  return json({ reported: true })
}
