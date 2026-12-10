import { recheckSavedBill } from "@uchi/services"
import { z } from "zod"
import { json, limited, problem, sameOrigin } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Check again: asks the biller whose number it is now (D-S04-6). */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (!sameOrigin(req)) return problem(403, "origin")
  if (limited(req, "bill-check", 12)) return problem(429, "slow-down")
  const { id } = await ctx.params
  if (!z.uuid().safeParse(id).success) return problem(404, "bill")
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const r = await recheckSavedBill(db(), v.accountId, id)
  if (!r) return problem(404, "bill")
  return json(r)
}
