import { linkPreview } from "@uchi/services"
import { json, limited, problem, sameOrigin } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** The price `/p` shows now, with the name checked again against the asker's (D-S04-6). Limited per address. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (!sameOrigin(req)) return problem(403, "origin")
  if (limited(req, "link-preview", 12)) return problem(429, "slow-down")
  const { id } = await ctx.params
  const r = await linkPreview(db(), id, await viewer())
  if (!r) return problem(404, "link")
  if (r.kind === "invalid") return problem(400, "invalid", { field: r.field })
  return json(r)
}
