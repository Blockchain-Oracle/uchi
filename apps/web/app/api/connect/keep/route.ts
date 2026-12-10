import { ConnectRequestId } from "@uchi/api"
import { connectKeep } from "@uchi/services"
import { json } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { consentCall } from "@/lib/server/oauth"
import { viewer } from "@/lib/server/session"

/** The same app signing in again while its allowance is live: "Keep it" continues that allowance, no Face ID. */
export async function POST(req: Request): Promise<Response> {
  const b = await consentCall(req, ConnectRequestId)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await connectKeep(db(), v, b.requestId))
}
