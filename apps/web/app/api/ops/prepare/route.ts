import { OpsPrepareRequest } from "@uchi/api"
import { prepareOps, rolesOf } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/**
 * One change in the ops console, prepared: the role and the target checked, the change stored, and a one-use
 * challenge for the operator's own passkey (acceptance/S07.md D-S07-2). Anyone who isn't an operator gets 404.
 */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "ops-prepare", 30)) return problem(429, "slow-down")
  const v = await viewer()
  if (!v || !rolesOf(v).length) return problem(404, "not-found")
  const b = await body(req, OpsPrepareRequest)
  if (b instanceof Response) return b
  const r = await prepareOps(db(), v, b.ask, b.reason).catch((e: unknown) => {
    console.error("ops prepare", e instanceof Error ? e.message : e)
    return { kind: "refused" as const, reason: "failed" }
  })
  return json(r)
}
