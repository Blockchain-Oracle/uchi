import { InvoiceWalletSubmitRequest } from "@uchi/api"
import { submitInvoiceWallet } from "@uchi/services"
import type { Hex } from "viem"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { currentDevice } from "@/lib/server/session"

/** The wallet's signature: checked, saved, then sent by the worker's relayer. Only the browser that asked. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (limited(req, "invoice-wallet", 10)) return problem(429, "slow-down")
  const b = await body(req, InvoiceWalletSubmitRequest)
  if (b instanceof Response) return b
  const device = await currentDevice()
  if (!device) return problem(403, "device")
  const { id } = await ctx.params
  const r = await submitInvoiceWallet(db(), device, id, b.signature as Hex)
  return r ? json(r) : problem(404, "invoice")
}
