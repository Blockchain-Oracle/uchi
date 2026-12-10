import { deleteReadBack, prepareDeleteAccount } from "@uchi/services"
import { json, limited, problem, sameOrigin } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** The read-back before deleting: what goes, and the dollars that stay at the address. */
export async function GET(): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  return json(await deleteReadBack(db(), v))
}

/** Delete: marked deleting, then one operation revokes every live allowance for Face ID. */
export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return problem(403, "origin")
  if (limited(req, "delete", 5)) return problem(429, "slow-down")
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await prepareDeleteAccount(db(), v))
}
