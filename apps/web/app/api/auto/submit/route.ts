import { AutoSubmitRequest } from "@uchi/api"
import { submitAuto } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** The signed operation: checked, sent, followed for up to 20 s. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "auto", 60)) return problem(429, "slow-down")
  const b = await body(req, AutoSubmitRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await submitAuto(db(), v, b.autoTopupId, b.assertion))
}
