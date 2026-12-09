import { CardSubmitRequest } from "@uchi/api"
import { submitCardOperation } from "@uchi/services"
import { body, json } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** The signed operation for a card (make, stop): checked, sent, followed. */
export async function POST(req: Request): Promise<Response> {
  const b = await body(req, CardSubmitRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await submitCardOperation(db(), v, b.cardId, b.assertion))
}
