import { SendHashRequest } from "@uchi/api"
import { sendOf } from "@uchi/services"
import type { Hex } from "viem"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Where one of the viewer's sends is: signing, sending, sent (with its transaction) or failed. */
export async function POST(req: Request): Promise<Response> {
  const b = await body(req, SendHashRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return problem(401, "session-expired")
  const s = await sendOf(db(), v, b.hash as Hex)
  return s ? json(s) : problem(404, "not-found")
}
