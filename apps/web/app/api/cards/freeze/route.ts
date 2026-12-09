import { CardFreezeRequest } from "@uchi/api"
import { setFrozen } from "@uchi/services"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Freeze or unfreeze at the issuer: no Face ID, nothing on chain. */
export async function POST(req: Request): Promise<Response> {
  const b = await body(req, CardFreezeRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const r = await setFrozen(db(), v, b.cardId, b.frozen).catch((e: unknown) => {
    console.error("freeze", e instanceof Error ? e.message : e)
    return { kind: "issuer-down" as const }
  })
  return json(r)
}
