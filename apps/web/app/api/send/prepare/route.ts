import { SendRequest } from "@uchi/api"
import { prepareSend } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Send: the checks, then one operation (`tUSD8.transfer`) for Face ID to sign. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "send", 6)) return problem(429, "slow-down")
  const b = await body(req, SendRequest)
  if (b instanceof Response) return b
  const amount = BigInt(b.amount)
  if (amount <= 0n) return problem(400, "invalid")
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await prepareSend(db(), v, { to: b.to, amount, invoiceId: b.invoiceId }))
}
