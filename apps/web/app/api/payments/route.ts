import { agentAllowance, oauthGrant, payment, quote } from "@uchi/db"
import { publicPayment } from "@uchi/services"
import { and, desc, eq, notInArray } from "drizzle-orm"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** The payer's recent payments (Home's list), each with the AI app that paid it, if one did. Payments that were never funded are left out. */
export async function GET(): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const rows = await db()
    .select({ p: payment, q: quote, by: oauthGrant.appName })
    .from(payment)
    .innerJoin(quote, eq(quote.id, payment.quoteId))
    // an AI app's payment says which app paid ("by Claude")
    .leftJoin(agentAllowance, eq(agentAllowance.id, payment.agentAllowanceId))
    .leftJoin(oauthGrant, eq(oauthGrant.id, agentAllowance.grantId))
    .where(and(eq(payment.accountId, v.accountId), notInArray(payment.status, ["not_funded"])))
    .orderBy(desc(payment.createdAt))
    .limit(20)
  return json({
    payments: rows.map((r) => ({
      ...publicPayment(r.p, r.q),
      verifiedName: r.p.verifiedName,
      by: r.by,
    })),
  })
}
