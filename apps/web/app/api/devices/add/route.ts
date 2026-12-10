import { JoinIdRequest } from "@uchi/api"
import { prepareAddDevice } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Add with Face ID: addPasskey for the new device's key, signed here. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "devices", 60)) return problem(429, "slow-down")
  const b = await body(req, JoinIdRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await prepareAddDevice(db(), v, b.joinId))
}
