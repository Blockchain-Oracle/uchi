import { prepareInvoiceCancel } from "@uchi/services"
import { json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Cancel: one operation (`Invoices.cancel`) for Face ID; refused while a payer's signature is in. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (limited(req, "invoice-cancel", 10)) return problem(429, "slow-down")
  const { id } = await ctx.params
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  const r = await prepareInvoiceCancel(db(), v, id)
  return r ? json(r) : problem(404, "invoice")
}
