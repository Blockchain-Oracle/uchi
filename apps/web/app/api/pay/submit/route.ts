import { SubmitRequest } from "@uchi/api"
import { submit } from "@uchi/services"
import { body, json } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

export async function POST(req: Request): Promise<Response> {
  const b = await body(req, SubmitRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await submit(db(), v, b.paymentId, b.assertion))
}
