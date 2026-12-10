import { RemoveDeviceRequest } from "@uchi/api"
import { prepareRemoveDevice } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Remove a device: removePasskey, signed by another device. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "devices", 60)) return problem(429, "slow-down")
  const b = await body(req, RemoveDeviceRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await prepareRemoveDevice(db(), v, b.credentialId))
}
