import { CardIdRequest } from "@uchi/api"
import { stopSharing } from "@uchi/services"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Stop sharing: the link, and whoever holds the card through it, can no longer use it. */
export async function POST(req: Request): Promise<Response> {
  const b = await body(req, CardIdRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  return (await stopSharing(db(), v, b.cardId)) ? json({ kind: "stopped" }) : problem(404, "card")
}
