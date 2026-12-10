import { agentGrants } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Autopay's AI apps: every connected app with its live allowance. */
export async function GET(): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  return json({ grants: await agentGrants(db(), v.accountId) })
}
