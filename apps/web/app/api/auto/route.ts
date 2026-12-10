import { autoViews } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** The account's auto top-ups, the ones that need you first. */
export async function GET(): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  return json({ autoTopups: await autoViews(db(), v.accountId) })
}
