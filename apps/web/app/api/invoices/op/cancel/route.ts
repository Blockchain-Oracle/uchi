import { SendHashRequest } from "@uchi/api"
import { cancelInvoiceOp } from "@uchi/services"
import type { Hex } from "viem"
import { body, json } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** Face ID was closed: the waiting operation is dropped, and a payer's hold with it. */
export async function POST(req: Request): Promise<Response> {
  const b = await body(req, SendHashRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ cancelled: false })
  return json({ cancelled: await cancelInvoiceOp(db(), v, b.hash as Hex) })
}
