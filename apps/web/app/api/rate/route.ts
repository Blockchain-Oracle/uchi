import { abroadOf } from "@uchi/config"
import { formatRateIn } from "@uchi/core"
import { abroadRate, latestRate } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"

/**
 * The rate the app shows dollars at while people type (the quote prices it again on the server): naira per dollar, or
 * for airtime abroad (`?serviceId=airtime-gh`) that country's units per dollar.
 */
export async function GET(req: Request): Promise<Response> {
  const serviceId = new URL(req.url).searchParams.get("serviceId")
  const abroad = serviceId ? abroadOf(serviceId) : null
  const r = abroad && serviceId ? (await abroadRate(db(), serviceId))?.rate : await latestRate(db())
  if (!r) return problem(503, "rate-unavailable")
  return json({
    text: formatRateIn(r.rate, abroad?.currency),
    scaled: r.rate.scaled.toString(),
    decimals: r.rate.decimals,
    source: r.source,
    at: r.at.toISOString(),
  })
}
