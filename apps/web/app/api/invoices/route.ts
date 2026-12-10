import { InvoiceSaveRequest } from "@uchi/api"
import { myInvoices, saveDraft } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

export const dynamic = "force-dynamic"

/** The sender's invoices: every row, the tab counts and what is owed, overdue and paid this month. */
export async function GET(): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "session")
  return json(await myInvoices(db(), v))
}

/** Saves a draft (new, or an edit of one not signed yet); a corrected copy names the invoice it replaces. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "invoice-save", 60)) return problem(429, "slow-down")
  const b = await body(req, InvoiceSaveRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  const r = await saveDraft(db(), v, {
    ...(b.id ? { id: b.id } : {}),
    draft: b.draft,
    ...(b.replacesId ? { replacesId: b.replacesId } : {}),
  })
  if (!r) return problem(404, "invoice")
  return json({ kind: "saved", id: r.id })
}
