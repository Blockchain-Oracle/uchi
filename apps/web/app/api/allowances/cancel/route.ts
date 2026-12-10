import { AllowanceIdRequest } from "@uchi/api"
import { cancelAllowanceOperation } from "@uchi/services"
import { body, json } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Face ID closed: the prepared operation is dropped (and a card made for it closed); nothing was allowed. */
export async function POST(req: Request): Promise<Response> {
  const b = await body(req, AllowanceIdRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ dropped: false })
  return json({ dropped: await cancelAllowanceOperation(db(), v, b.allowanceId) })
}
