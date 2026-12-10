import { DisplayNameRequest } from "@uchi/api"
import { setDisplayName } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** The name shown on pay links and to family. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "settings", 60)) return problem(429, "slow-down")
  const b = await body(req, DisplayNameRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json({ name: await setDisplayName(db(), v, b.name) })
}
