import { prepareInvoicePay } from "@uchi/services"
import { json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Pay with Face ID from an Uchi account: approve and pay in one operation. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (limited(req, "invoice-pay", 10)) return problem(429, "slow-down")
  const { id } = await ctx.params
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "invoice-signed-out", values: {} })
  const r = await prepareInvoicePay(db(), v, id)
  return r ? json(r) : problem(404, "invoice")
}
