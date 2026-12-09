import { reserveTestMeter } from "@uchi/services"
import { json, limited, problem, sameOrigin } from "@/lib/server/api"
import { db } from "@/lib/server/db"

/** "Try a test meter": a DisCo's test meter held for this visitor for five minutes. */
export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return problem(403, "origin")
  if (limited(req, "test-meter", 10)) return problem(429, "slow-down")
  const meter = await reserveTestMeter(db())
  return meter ? json(meter) : problem(503, "all-busy")
}
