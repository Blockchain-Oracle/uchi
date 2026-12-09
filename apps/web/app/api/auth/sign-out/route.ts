import { endSession } from "@uchi/services"
import { json, problem, sameOrigin } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { clearSession, sessionToken } from "@/lib/server/session"

export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return problem(403, "origin")
  const token = await sessionToken()
  if (token) await endSession(db(), token)
  await clearSession()
  return json({ signedIn: false })
}
