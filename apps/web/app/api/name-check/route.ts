import { NameCheckRequest } from "@uchi/api"
import { nameCheckAnswer } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"

export async function POST(req: Request): Promise<Response> {
  const b = await body(req, NameCheckRequest)
  if (b instanceof Response) return b
  if (limited(req, "name-check", 30)) return problem(429, "slow-down")
  return json(await nameCheckAnswer(db(), b))
}
