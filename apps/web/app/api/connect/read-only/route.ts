import { ConnectRequestId } from "@uchi/api"
import { connectReadOnly } from "@uchi/services"
import { json } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { consentCall } from "@/lib/server/oauth"
import { viewer } from "@/lib/server/session"

/** "Read only, no paying": the app may look, never pay; it gets its code at once. */
export async function POST(req: Request): Promise<Response> {
  const b = await consentCall(req, ConnectRequestId)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await connectReadOnly(db(), v, b.requestId))
}
