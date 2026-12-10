import { loadPayment, privatePayment } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** The payer's own payment, with the name, the number and the token. Nobody else's session gets it. */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await ctx.params
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const row = await loadPayment(db(), { id })
  if (!row || row.p.accountId !== v.accountId) return problem(404, "payment")
  return json(privatePayment(row.p, row.q, row.signed))
}
