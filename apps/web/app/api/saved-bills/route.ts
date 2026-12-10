import { BILL_KINDS } from "@uchi/config"
import { billBadges, saveBill, savedBills } from "@uchi/services"
import { z } from "zod"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

const SaveRequest = z.object({
  label: z.string().trim().min(1).max(40),
  kind: z.enum(BILL_KINDS),
  serviceId: z.string().min(2).max(40),
  number: z.string().regex(/^\d{10,13}$/),
  variant: z.string().max(40).nullable().default(null),
  verifiedName: z.string().max(120).nullable().default(null),
})

export async function GET(): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const [bills, badges] = await Promise.all([
    savedBills(db(), v.accountId),
    billBadges(db(), v.accountId),
  ])
  const none = { autoTopupId: null, aiApps: [], sticker: false }
  return json({ bills: bills.map((b) => ({ ...b, badges: badges.get(b.id) ?? none })) })
}

export async function POST(req: Request): Promise<Response> {
  const b = await body(req, SaveRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const bill = await saveBill(db(), v.accountId, b)
  return bill ? json({ bill }) : json({ kind: "condition", id: "name-not-found", values: {} }, 422)
}
