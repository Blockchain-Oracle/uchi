import { AllowanceStopRequest } from "@uchi/api"
import { disconnectGrant, prepareStopAllowance } from "@uchi/services"
import { body, json } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/**
 * Stop on the web is the owner's own `revoke` with Face ID (flows/allowance.md § Stop). With nothing live, Disconnect
 * ends the connection at once.
 */
export async function POST(req: Request): Promise<Response> {
  const b = await body(req, AllowanceStopRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  const prepared = await prepareStopAllowance(db(), v, b.grantId)
  if (prepared.kind === "nothing-live" && b.disconnect) {
    return json(
      (await disconnectGrant(db(), v, b.grantId))
        ? { kind: "disconnected" }
        : { kind: "condition", id: "connect-expired", values: {} },
    )
  }
  return json(prepared)
}
