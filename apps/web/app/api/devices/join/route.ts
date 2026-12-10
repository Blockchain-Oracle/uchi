import { startJoin } from "@uchi/services"
import { json, limited, problem, sameOrigin } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Add a device: a one-use link for 10 minutes, shown here as a QR. */
export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return problem(403, "origin")
  if (limited(req, "join", 10)) return problem(429, "slow-down")
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await startJoin(db(), v))
}
