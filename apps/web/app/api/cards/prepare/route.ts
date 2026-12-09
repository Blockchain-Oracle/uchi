import { CardTermsRequest } from "@uchi/api"
import { prepareCard } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Get a card: the issuer's card (paused) and the operation to sign with Face ID. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "card-prepare", 6)) return problem(429, "slow-down")
  const b = await body(req, CardTermsRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(
    await prepareCard(db(), v, {
      name: b.name,
      cap: BigInt(b.cap),
      most: BigInt(b.most),
      period: b.period,
      endsAt: new Date(b.endsAt),
      shopKinds: b.shopKinds,
      onePurchase: b.onePurchase,
    }),
  )
}
