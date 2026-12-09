import { CardIdRequest } from "@uchi/api"
import { prepareOwed } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Pay what is owed: the approval and the payment, one operation to sign with Face ID. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "card-owed", 6)) return problem(429, "slow-down")
  const b = await body(req, CardIdRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await prepareOwed(db(), v, b.cardId))
}
