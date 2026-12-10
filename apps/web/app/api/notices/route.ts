import { noticesOf } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** The bell: the newest notices and how many are unread. */
export async function GET(): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  return json(await noticesOf(db(), v.accountId))
}
