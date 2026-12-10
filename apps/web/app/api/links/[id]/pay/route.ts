import { LinkPayRequest } from "@uchi/api"
import { payLinkWithPasskey } from "@uchi/services"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Pay a link with Face ID: takes the lease, then prepares the S02 operation with the link's quote (D-S04-4). */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const b = await body(req, LinkPayRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  const { id } = await ctx.params
  const r = await payLinkWithPasskey(db(), v, id, b.previewId)
  if (!r) return problem(404, "link")
  if (r.kind === "missing") return problem(404, "preview")
  if (r.kind === "invalid") return problem(400, "invalid", { field: r.field })
  return json(r)
}
