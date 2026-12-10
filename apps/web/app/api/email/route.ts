import { addEmail, emailFor } from "@uchi/services"
import { z } from "zod"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { OwnerInput, ownerOf } from "@/lib/server/email-owner"
import { actor } from "@/lib/server/session"

/** The address an account, a link's asker or a payment's payer gave, and whether it is confirmed. */
export async function GET(req: Request): Promise<Response> {
  const q = new URL(req.url).searchParams
  const input = OwnerInput.safeParse({ owner: q.get("owner"), id: q.get("id") ?? undefined })
  if (!input.success) return problem(400, "owner")
  const a = await actor()
  const o = ownerOf(input.data, a)
  if (!o) return problem(401, "signed-out")
  return json({ email: await emailFor(db(), a, o) })
}

const Add = OwnerInput.extend({ address: z.string().max(320) })

/** Gives an address and sends it a confirmation link (D-S04-11). */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "email", 6)) return problem(429, "slow-down")
  const b = await body(req, Add)
  if (b instanceof Response) return b
  const a = await actor()
  const o = ownerOf(b, a)
  if (!o) return problem(401, "signed-out")
  const r = await addEmail(db(), a, o, b.address)
  if (r.kind === "not-yours") return problem(403, "not-yours")
  return json(r)
}
