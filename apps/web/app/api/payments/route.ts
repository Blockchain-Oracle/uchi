import { payment, quote } from "@uchi/db"
import { publicPayment } from "@uchi/services"
import { and, desc, eq, notInArray } from "drizzle-orm"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** The payer's recent payments (Home's list). Payments that were never funded are left out. */
export async function GET(): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const rows = await db()
    .select({ p: payment, q: quote })
    .from(payment)
    .innerJoin(quote, eq(quote.id, payment.quoteId))
    .where(and(eq(payment.accountId, v.accountId), notInArray(payment.status, ["not_funded"])))
    .orderBy(desc(payment.createdAt))
    .limit(20)
  return json({
    payments: rows.map((r) => ({ ...publicPayment(r.p, r.q), verifiedName: r.p.verifiedName })),
  })
}
