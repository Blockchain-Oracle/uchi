import { AutoTermsRequest } from "@uchi/api"
import { prepareAuto } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Turn on or Change: the terms become one operation for Face ID. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "auto", 60)) return problem(429, "slow-down")
  const b = await body(req, AutoTermsRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await prepareAuto(db(), v, b))
}
