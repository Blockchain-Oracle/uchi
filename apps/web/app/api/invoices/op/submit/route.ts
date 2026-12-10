import { InvoiceOpRequest } from "@uchi/api"
import { submitInvoiceOp } from "@uchi/services"
import type { Hex } from "viem"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

/** A signed invoice operation (pay with Face ID, or cancel): checked, sent, followed. */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "invoice-op", 10)) return problem(429, "slow-down")
  const b = await body(req, InvoiceOpRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return json({ kind: "condition", id: "session-expired", values: {} })
  return json(await submitInvoiceOp(db(), v, b.hash as Hex, b.assertion))
}
