import { autoPage } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** One auto top-up's page: its terms, the period's numbers from Aevum, its next runs and its runs. */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const view = await autoPage(db(), v.accountId, (await ctx.params).id)
  return view ? json(view) : problem(404, "not-found")
}
