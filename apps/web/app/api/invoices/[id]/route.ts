import { InvoiceId } from "@uchi/api"
import { deleteDraft, senderInvoice } from "@uchi/services"
import { json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

export const dynamic = "force-dynamic"

/** The sender's own page: the paper, the timeline, the client's email and reminders. */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await ctx.params
  const v = await viewer()
  if (!v) return problem(401, "session")
  if (!InvoiceId.safeParse(id).success) return problem(404, "invoice")
  const r = await senderInvoice(db(), v, id)
  return r ? json(r) : problem(404, "invoice")
}

/** A draft is deleted outright (a signed invoice is cancelled instead, with Face ID). */
export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (limited(req, "invoice-delete", 20)) return problem(429, "slow-down")
  const { id } = await ctx.params
  const v = await viewer()
  if (!v) return problem(401, "session")
  return json({ deleted: await deleteDraft(db(), v, id) })
}
