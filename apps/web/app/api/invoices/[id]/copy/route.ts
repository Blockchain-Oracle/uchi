import { InvoiceCopyRequest } from "@uchi/api"
import { duplicateOf } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Duplicate, or a corrected copy of an open invoice (signing it cancels the old one on Aevum). */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (limited(req, "invoice-copy", 20)) return problem(429, "slow-down")
  const b = await body(req, InvoiceCopyRequest)
  if (b instanceof Response) return b
  const { id } = await ctx.params
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  const r = await duplicateOf(db(), v, id, b.correct)
  return r ? json({ kind: "saved", id: r.id }) : problem(404, "invoice")
}
