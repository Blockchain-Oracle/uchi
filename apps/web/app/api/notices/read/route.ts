import { readNotices } from "@uchi/services"
import { z } from "zod"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

const ReadRequest = z.object({ id: z.string().uuid().optional() })

/** Mark one notice read (opening it), or all of them (Mark all read). */
export async function POST(req: Request): Promise<Response> {
  const b = await body(req, ReadRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  await readNotices(db(), v.accountId, b.id)
  return json({ ok: true })
}
