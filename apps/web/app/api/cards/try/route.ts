import { CardTryRequest } from "@uchi/api"
import { tryPurchase } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** A test purchase through the issuer's simulator: the issuer then asks our gateway, as a shop's terminal would. */
export async function POST(req: Request): Promise<Response> {
  // the issuer's test system takes one simulated write a second
  if (limited(req, "card-try", 12)) return problem(429, "slow-down")
  const b = await body(req, CardTryRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const r = await tryPurchase(db(), v, b.cardId, { kind: b.kind, cents: b.cents }).catch(
    (e: unknown) => {
      console.error("try", e instanceof Error ? e.message : e)
      return { kind: "issuer-down" as const }
    },
  )
  return json(r)
}
