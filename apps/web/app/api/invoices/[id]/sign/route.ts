import { prepareSign } from "@uchi/services"
import { json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Fixes the number, the paper and the typed data, and gives Face ID the challenge to sign. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (limited(req, "invoice-sign", 10)) return problem(429, "slow-down")
  const { id } = await ctx.params
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  const r = await prepareSign(db(), v, id)
  return r ? json(r) : problem(404, "invoice")
}
