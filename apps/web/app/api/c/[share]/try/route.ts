import { HolderTryRequest } from "@uchi/api"
import { CARD_SHARE_LIMITS } from "@uchi/config"
import { holderTry } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { held } from "../held"

/** Try the card, as its holder: a test purchase through the issuer's simulator, answered by our gateway. */
export async function POST(req: Request, ctx: { params: Promise<{ share: string }> }) {
  if (limited(req, "holder-try", CARD_SHARE_LIMITS.triesPerMinute)) return problem(429, "slow-down")
  const b = await body(req, HolderTryRequest)
  if (b instanceof Response) return b
  const h = await held(ctx)
  if (h instanceof Response) return h
  const r = await holderTry(h, { kind: b.kind, cents: b.cents }).catch((e: unknown) => {
    console.error("holder try", e instanceof Error ? e.message : e)
    return { kind: "issuer-down" as const }
  })
  return json(r)
}
