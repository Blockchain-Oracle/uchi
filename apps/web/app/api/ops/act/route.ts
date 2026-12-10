import { OpsActRequest } from "@uchi/api"
import { actOps, rolesOf } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Runs a prepared change after the operator's passkey: the stored change, once (acceptance/S07.md D-S07-2). */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "ops-act", 30)) return problem(429, "slow-down")
  const v = await viewer()
  if (!v || !rolesOf(v).length) return problem(404, "not-found")
  const b = await body(req, OpsActRequest)
  if (b instanceof Response) return b
  return json(await actOps(db(), v, b.id, b.response as never))
}
