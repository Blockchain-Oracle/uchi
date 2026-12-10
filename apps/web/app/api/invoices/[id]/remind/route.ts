import { InvoiceRemindRequest } from "@uchi/api"
import { remindNow } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Remind now (one a day at most), or on the test network "Send the next reminder now". */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (limited(req, "invoice-remind", 6)) return problem(429, "slow-down")
  const b = await body(req, InvoiceRemindRequest)
  if (b instanceof Response) return b
  const { id } = await ctx.params
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  const r = await remindNow(db(), v, id, { test: b.test === true })
  return r ? json(r) : problem(404, "invoice")
}
