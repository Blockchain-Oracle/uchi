import { SendSubmitRequest } from "@uchi/api"
import { submitSend } from "@uchi/services"
import type { Hex } from "viem"
import { body, json } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** The signed send: checked, sent, followed. */
export async function POST(req: Request): Promise<Response> {
  const b = await body(req, SendSubmitRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await submitSend(db(), v, b.hash as Hex, b.assertion))
}
