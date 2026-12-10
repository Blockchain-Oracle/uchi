import { settingsOf } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { sessionCredential, viewer } from "@/lib/server/session"

/** Settings: the name, the address, the switches and the devices (this browser's own marked). */
export async function GET(): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  return json(await settingsOf(db(), v, await sessionCredential()))
}
