import { AccountOpRequest } from "@uchi/api"
import { cancelAccountOperation } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Face ID was closed: the operation is dropped. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "account", 60)) return problem(429, "slow-down")
  const b = await body(req, AccountOpRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json({ dropped: await cancelAccountOperation(db(), v, b.hash) })
}
