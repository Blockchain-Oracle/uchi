import { loadPayment, publicPayment } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"

/** The public receipt: no token, no name or address, no full number. */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await ctx.params
  const row = await loadPayment(db(), { slug })
  if (!row || row.p.status === "signing" || row.p.status === "not_funded")
    return problem(404, "receipt")
  return json(publicPayment(row.p, row.q, row.signed))
}
