import { renameSavedBill } from "@uchi/services"
import { z } from "zod"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

const Rename = z.object({ label: z.string().trim().min(1).max(40) })

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const b = await body(req, Rename)
  if (b instanceof Response) return b
  const { id } = await ctx.params
  if (!z.uuid().safeParse(id).success) return problem(404, "bill")
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  if (!(await renameSavedBill(db(), v.accountId, id, b.label))) return problem(404, "bill")
  return json({ label: b.label })
}
