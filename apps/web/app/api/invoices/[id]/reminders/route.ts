import { InvoiceRemindersRequest } from "@uchi/api"
import { setReminders } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Reminders on or off for an open invoice. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (limited(req, "invoice-reminders", 20)) return problem(429, "slow-down")
  const b = await body(req, InvoiceRemindersRequest)
  if (b instanceof Response) return b
  const { id } = await ctx.params
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  const r = await setReminders(db(), v, id, b.on)
  return r ? json(r) : problem(404, "invoice")
}
