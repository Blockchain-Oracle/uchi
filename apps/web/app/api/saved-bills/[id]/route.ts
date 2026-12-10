import { savedBillView } from "@uchi/services"
import { z } from "zod"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { currentDevice, viewer } from "@/lib/server/session"

/** A saved bill's page: its payments and tokens, its links, and its name as last checked. */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await ctx.params
  if (!z.uuid().safeParse(id).success) return problem(404, "bill")
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const bill = await savedBillView(db(), { viewer: v, device: await currentDevice() }, id)
  if (!bill) return problem(404, "bill")
  return json({ bill })
}
