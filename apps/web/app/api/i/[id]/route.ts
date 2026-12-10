import { viewInvoice } from "@uchi/services"
import { json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { actor } from "@/lib/server/session"

export const dynamic = "force-dynamic"

/** `/i/<id>` for anyone with the link: the paper as signed, checked on Aevum now. */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (limited(req, "invoice-view", 60)) return problem(429, "slow-down")
  const { id } = await ctx.params
  const r = await viewInvoice(db(), id, await actor())
  return r ? json(r) : problem(404, "invoice")
}
