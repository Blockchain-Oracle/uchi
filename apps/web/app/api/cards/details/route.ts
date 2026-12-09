import { CardDetailsRequest } from "@uchi/api"
import { cardDetails, signInOptions, verifyFresh } from "@uchi/services"
import { body, json, limited, problem, sameOrigin } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** A challenge for the fresh Face ID that shows a card's details. */
export async function GET(req: Request): Promise<Response> {
  if (limited(req, "card-details", 10)) return problem(429, "slow-down")
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  return json(await signInOptions(db()))
}

/**
 * After that Face ID: a one-time session for the issuer's own details frames. The number never passes through
 * here; the browser loads it from the issuer.
 */
export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return problem(403, "origin")
  const b = await body(req, CardDetailsRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const ok = await verifyFresh(db(), v, b.challengeId, b.response as never)
  if (!ok) return json({ kind: "refused" })
  const s = await cardDetails(db(), v, b.cardId).catch((e: unknown) => {
    console.error("details", e instanceof Error ? e.message : e)
    return null
  })
  return s ? json({ kind: "session", ...s }) : json({ kind: "refused" })
}
