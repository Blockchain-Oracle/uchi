import { AllowanceFinishRequest } from "@uchi/api"
import { finishAllowance } from "@uchi/services"
import { json } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { consentCall } from "@/lib/server/oauth"
import { viewer } from "@/lib/server/session"

/** Asked again while an allowance is still on its way: allowed (and the app's code), still sending, or failed. */
export async function POST(req: Request): Promise<Response> {
  const b = await consentCall(req, AllowanceFinishRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await finishAllowance(db(), v, b.allowanceId, b.requestId))
}
