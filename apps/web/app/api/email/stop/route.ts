import { stopEmail } from "@uchi/services"
import { z } from "zod"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"

/** The stop link at the foot of every email. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "email-stop", 10)) return problem(429, "slow-down")
  const b = await body(req, z.object({ a: z.string().max(40), s: z.string().max(64) }))
  if (b instanceof Response) return b
  const done = await stopEmail(db(), b.a, b.s)
  return done ? json(done) : problem(404, "gone")
}
