import { AutoIdRequest } from "@uchi/api"
import { finishAuto } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Where its operation stands now. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "auto", 60)) return problem(429, "slow-down")
  const b = await body(req, AutoIdRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await finishAuto(db(), v, b.autoTopupId))
}
