import { accountRefusals } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** What Aevum refused the account's AI apps, newest first (Home's Needs you and Activity). */
export async function GET(): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  return json({ refusals: await accountRefusals(db(), v.accountId) })
}
