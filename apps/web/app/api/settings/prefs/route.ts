import { NotifyPrefsRequest } from "@uchi/api"
import { setNotifyPref } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** One notice switch (security notices are always on). */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "settings", 60)) return problem(429, "slow-down")
  const b = await body(req, NotifyPrefsRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json({ prefs: await setNotifyPref(db(), v, b.topic, b.on) })
}
