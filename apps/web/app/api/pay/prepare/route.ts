import { PrepareRequest } from "@uchi/api"
import { prepare } from "@uchi/services"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

export async function POST(req: Request): Promise<Response> {
  const b = await body(req, PrepareRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  const r = await prepare(db(), v, b.previewId)
  if (r.kind === "missing") return problem(404, "preview")
  if (r.kind === "invalid") return problem(400, "invalid", { field: r.field })
  return json(r)
}
