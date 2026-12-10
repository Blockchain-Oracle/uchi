import { JoinCodeRequest } from "@uchi/api"
import { joinOptions } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"

/** The new device's passkey options: this account's own user handle, none of its keys again. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "join-options", 20)) return problem(429, "slow-down")
  const b = await body(req, JoinCodeRequest)
  if (b instanceof Response) return b
  return json(await joinOptions(db(), b.code))
}
