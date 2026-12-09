import { CardIdRequest } from "@uchi/api"
import { cancelCardOperation } from "@uchi/services"
import { body, json } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Face ID was closed: the prepared operation is dropped; a card being made is closed at the issuer. */
export async function POST(req: Request): Promise<Response> {
  const b = await body(req, CardIdRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ cancelled: false })
  return json({ cancelled: await cancelCardOperation(db(), v, b.cardId) })
}
