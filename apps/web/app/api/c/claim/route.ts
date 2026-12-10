import { ClaimShareRequest } from "@uchi/api"
import { claimShare } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { deviceForWrite } from "@/lib/server/session"

/**
 * Keep this card on this phone (pre-mortem #9): opening `/c/<code>` binds nothing; this tap does, in one
 * transaction. The first browser wins; its retries are fine; any other gets `card-link-taken`.
 */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "card-claim", 10)) return problem(429, "slow-down")
  const b = await body(req, ClaimShareRequest)
  if (b instanceof Response) return b
  const r = await claimShare(db(), b.code, await deviceForWrite())
  return r ? json(r) : problem(404, "share")
}
