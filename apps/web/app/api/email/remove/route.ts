import { removeEmail } from "@uchi/services"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { OwnerInput, ownerOf } from "@/lib/server/email-owner"
import { actor } from "@/lib/server/session"

/** Stops every email to the address an owner gave. */
export async function POST(req: Request): Promise<Response> {
  const b = await body(req, OwnerInput)
  if (b instanceof Response) return b
  const a = await actor()
  const o = ownerOf(b, a)
  if (!o) return problem(401, "signed-out")
  if (!(await removeEmail(db(), a, o))) return problem(403, "not-yours")
  return json({ removed: true })
}
