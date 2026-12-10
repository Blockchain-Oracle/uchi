import { InvoiceSignRequest } from "@uchi/api"
import { submitSign } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** The passkey's signature: checked as the account checks it, then the invoice opens and its email goes. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (limited(req, "invoice-sign", 10)) return problem(429, "slow-down")
  const b = await body(req, InvoiceSignRequest)
  if (b instanceof Response) return b
  const { id } = await ctx.params
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await submitSign(db(), v, id, b.assertion))
}
