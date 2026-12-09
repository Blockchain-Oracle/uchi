import { CardIdRequest } from "@uchi/api"
import { prepareStop } from "@uchi/services"
import { body, json } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Stop this card: the revoke to sign with Face ID; the card closes at the issuer once it is mined. */
export async function POST(req: Request): Promise<Response> {
  const b = await body(req, CardIdRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await prepareStop(db(), v, b.cardId))
}
