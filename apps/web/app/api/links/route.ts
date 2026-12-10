import { MakeLinkRequest } from "@uchi/api"
import { makeLink, myLinks } from "@uchi/services"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { actor, deviceForWrite, viewer } from "@/lib/server/session"

/** Make a pay link (acceptance/S04.md C1). Signed out, this browser owns it until it signs in. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "link-make", 10)) return problem(429, "slow-down")
  const b = await body(req, MakeLinkRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  const r = await makeLink(db(), { viewer: v, device: v ? null : await deviceForWrite() }, b)
  if (r.kind === "invalid") return problem(400, "invalid", { field: r.field })
  return json(r)
}

/** The links this account, or this browser, asked for. */
export async function GET(): Promise<Response> {
  return json({ links: await myLinks(db(), await actor()) })
}
