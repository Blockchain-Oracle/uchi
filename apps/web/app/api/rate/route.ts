import { formatRate } from "@uchi/core"
import { latestRate } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"

/** The naira rate the app shows dollars at while people type (the quote prices it again on the server). */
export async function GET(): Promise<Response> {
  const r = await latestRate(db())
  if (!r) return problem(503, "rate-unavailable")
  return json({
    text: formatRate(r.rate),
    scaled: r.rate.scaled.toString(),
    decimals: r.rate.decimals,
    source: r.source,
    at: r.at.toISOString(),
  })
}
