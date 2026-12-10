import { AllowancePrepareRequest } from "@uchi/api"
import { prepareAllowance } from "@uchi/services"
import { json } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { consentCall } from "@/lib/server/oauth"
import { viewer } from "@/lib/server/session"

/**
 * Allow (from a sign-in) or Change (an existing connection): the terms checked, the bills hashed here from the saved
 * bills, an optional card made paused at the issuer, and one operation for Face ID (revoke the old, approve, allow).
 */
export async function POST(req: Request): Promise<Response> {
  const b = await consentCall(req, AllowancePrepareRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  const { requestId, grantId, ...terms } = b
  return json(await prepareAllowance(db(), v, { requestId, grantId }, terms))
}
