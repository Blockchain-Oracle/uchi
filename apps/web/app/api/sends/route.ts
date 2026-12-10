import { sendsOf } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** The viewer's sends, newest first, for Activity and Home's Recent. */
export async function GET(): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  return json({ sends: await sendsOf(db(), v) })
}
