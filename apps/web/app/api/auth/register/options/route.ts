import { registrationOptions } from "@uchi/services"
import { json, limited, problem, sameOrigin } from "@/lib/server/api"
import { db } from "@/lib/server/db"

export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return problem(403, "origin")
  if (limited(req, "register", 20)) return problem(429, "slow-down")
  return json(await registrationOptions(db()))
}
