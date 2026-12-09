import { CancelRequest } from "@uchi/api"
import { prepareReclaim } from "@uchi/services"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Take it back: prepares the payer's own `refundExpired`, to sign with Face ID and send through submit. */
export async function POST(req: Request): Promise<Response> {
  const b = await body(req, CancelRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  const r = await prepareReclaim(db(), v, b.paymentId)
  if (r.kind === "missing") return problem(404, "payment")
  return json(r)
}
