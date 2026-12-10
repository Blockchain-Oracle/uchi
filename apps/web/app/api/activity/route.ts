import { ActivityQuery } from "@uchi/api"
import { activityPage } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** A page of Activity with its tab counts, filtered on the server (acceptance/S06.md D-S06-8). */
export async function GET(req: Request): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const parsed = ActivityQuery.safeParse(Object.fromEntries(new URL(req.url).searchParams))
  if (!parsed.success) return problem(400, "invalid")
  const { cursor, ...f } = parsed.data
  return json(await activityPage(db(), v, f, cursor))
}
