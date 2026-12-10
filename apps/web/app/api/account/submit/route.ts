import { AccountSubmitRequest } from "@uchi/api"
import { submitAccountOperation } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** A device or deletion operation, signed: checked, sent, followed. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "account", 60)) return problem(429, "slow-down")
  const b = await body(req, AccountSubmitRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await submitAccountOperation(db(), v, b.hash, b.assertion))
}
