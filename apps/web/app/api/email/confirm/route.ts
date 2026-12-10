import { confirmEmail } from "@uchi/services"
import { z } from "zod"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"

/** The confirmation page's button: the address may now get emails. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "email-confirm", 10)) return problem(429, "slow-down")
  const b = await body(req, z.object({ t: z.string().max(80) }))
  if (b instanceof Response) return b
  const done = await confirmEmail(db(), b.t)
  return done ? json(done) : problem(404, "gone")
}
