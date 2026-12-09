import { CardLimitRequest } from "@uchi/api"
import { prepareLimit } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Change the limit: the revoke and the new allowance, one operation to sign with Face ID. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "card-limit", 6)) return problem(429, "slow-down")
  const b = await body(req, CardLimitRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(
    await prepareLimit(db(), v, b.cardId, {
      cap: BigInt(b.cap),
      most: BigInt(b.most),
      period: b.period,
      shopKinds: b.shopKinds,
    }),
  )
}
