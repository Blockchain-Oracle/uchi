import { holderDetails } from "@uchi/services"
import { json, limited, problem, sameOrigin } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { held } from "../held"

/**
 * Show details, as the holder: a one-time session for the issuer's own frames (the number never passes through
 * here). The card's owner gets the security email that names who opened it.
 */
export async function POST(req: Request, ctx: { params: Promise<{ share: string }> }) {
  if (!sameOrigin(req)) return problem(403, "origin")
  if (limited(req, "holder-details", 6)) return problem(429, "slow-down")
  const h = await held(ctx)
  if (h instanceof Response) return h
  const s = await holderDetails(db(), h).catch((e: unknown) => {
    console.error("holder details", e instanceof Error ? e.message : e)
    return null
  })
  return s ? json({ kind: "session", ...s }) : json({ kind: "refused" })
}
