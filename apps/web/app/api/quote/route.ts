import { PreviewRequest } from "@uchi/api"
import { makePreview } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** The price review shows: naira, dollars, the rate and its source. Anyone may ask; nothing is signed. */
export async function POST(req: Request): Promise<Response> {
  const b = await body(req, PreviewRequest)
  if (b instanceof Response) return b
  if (limited(req, "quote", 40)) return problem(429, "slow-down")
  const v = await viewer()
  const r = await makePreview(db(), b.ask, v?.accountId ?? null)
  if (r.kind === "invalid") return problem(400, "invalid", { field: r.field })
  return json(r)
}
