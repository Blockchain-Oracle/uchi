import { AutoActRequest } from "@uchi/api"
import { autoAct } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Skip, Undo skip, Pause, Resume, Confirm the new name, Run the next one now: the scheduler's own records. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "auto", 60)) return problem(429, "slow-down")
  const b = await body(req, AutoActRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await autoAct(db(), v, b.autoTopupId, b.act))
}
