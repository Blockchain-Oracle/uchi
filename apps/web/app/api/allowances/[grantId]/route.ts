import { agentGrantPage } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** The allowance page: the app, its allowance and history, its card, what it paid and bought, and its refusals. */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ grantId: string }> },
): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const { grantId } = await ctx.params
  if (!/^[0-9a-f-]{36}$/.test(grantId)) return problem(404, "not-found")
  const page = await agentGrantPage(db(), v, grantId)
  return page ? json(page) : problem(404, "not-found")
}
