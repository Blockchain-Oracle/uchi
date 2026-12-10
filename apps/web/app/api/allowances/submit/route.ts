import { AllowanceSubmitRequest } from "@uchi/api"
import { submitAllowance } from "@uchi/services"
import { json } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { consentCall } from "@/lib/server/oauth"
import { viewer } from "@/lib/server/session"

/** The signed allowance operation: checked, sent, waited for; once read back on chain, a waiting app gets its code. */
export async function POST(req: Request): Promise<Response> {
  const b = await consentCall(req, AllowanceSubmitRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(
    await submitAllowance(db(), v, b.allowanceId, b.assertion, {
      requestId: b.requestId,
      disconnect: b.disconnect,
    }),
  )
}
