import { SendHashRequest } from "@uchi/api"
import { cancelSend } from "@uchi/services"
import type { Hex } from "viem"
import { body, json } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Face ID was closed: the waiting send is dropped. */
export async function POST(req: Request): Promise<Response> {
  const b = await body(req, SendHashRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ cancelled: false })
  return json({ cancelled: await cancelSend(db(), v, b.hash as Hex) })
}
