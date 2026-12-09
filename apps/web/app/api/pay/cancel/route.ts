import { CancelRequest } from "@uchi/api"
import { cancel } from "@uchi/services"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

export async function POST(req: Request): Promise<Response> {
  const b = await body(req, CancelRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  return json({ cancelled: await cancel(db(), v, b.paymentId) })
}
