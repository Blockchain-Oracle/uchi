import { ConnectRequestId } from "@uchi/api"
import { denyRequest } from "@uchi/services"
import { json } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { consentCall } from "@/lib/server/oauth"

/** "Not now": the app hears access_denied; nothing is saved. */
export async function POST(req: Request): Promise<Response> {
  const b = await consentCall(req, ConnectRequestId)
  if (b instanceof Response) return b
  return json({ redirect: await denyRequest(db(), b.requestId) })
}
