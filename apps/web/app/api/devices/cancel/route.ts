import { JoinIdRequest } from "@uchi/api"
import { cancelJoin } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Cancel adding a device: its waiting passkey is dropped. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "devices", 60)) return problem(429, "slow-down")
  const b = await body(req, JoinIdRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json({ cancelled: await cancelJoin(db(), v, b.joinId) })
}
