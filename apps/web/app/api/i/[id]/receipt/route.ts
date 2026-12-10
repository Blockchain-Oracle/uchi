import { InvoiceReceiptRequest } from "@uchi/api"
import { emailInvoiceReceipt, normalizeEmail } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { actor } from "@/lib/server/session"

/** The payer asks for the receipt by email. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (limited(req, "invoice-receipt", 5)) return problem(429, "slow-down")
  const b = await body(req, InvoiceReceiptRequest)
  if (b instanceof Response) return b
  const address = normalizeEmail(b.email)
  if (!address) return json({ kind: "invalid" })
  const { id } = await ctx.params
  const r = await emailInvoiceReceipt(db(), await actor(), id, address)
  return r ? json(r) : problem(404, "invoice")
}
