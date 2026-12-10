import { ActivityQuery } from "@uchi/api"
import { activityCsv } from "@uchi/services"
import { problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Export: the same rows as Activity with the same filters, every page, as CSV (Settings, Data uses it too). */
export async function GET(req: Request): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const parsed = ActivityQuery.safeParse(Object.fromEntries(new URL(req.url).searchParams))
  if (!parsed.success) return problem(400, "invalid")
  const { cursor: _c, ...f } = parsed.data
  const csv = await activityCsv(db(), v, f)
  const day = new Date().toISOString().slice(0, 10)
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="uchi-activity-${day}.csv"`,
      "cache-control": "no-store",
    },
  })
}
