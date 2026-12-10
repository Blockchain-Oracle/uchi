import { deleteSavedBill } from "@uchi/services"
import { z } from "zod"
import { json, problem, sameOrigin } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Deletes a saved bill; its payments and links stay. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (!sameOrigin(req)) return problem(403, "origin")
  const { id } = await ctx.params
  if (!z.uuid().safeParse(id).success) return problem(404, "bill")
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  if (!(await deleteSavedBill(db(), v.accountId, id))) return problem(404, "bill")
  return json({ deleted: true })
}
