import { joinView } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** The join as this device sees it: waiting, then the new device's name and its four digits. */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const view = await joinView(db(), v, (await ctx.params).id)
  return view ? json(view) : problem(404, "not-found")
}
