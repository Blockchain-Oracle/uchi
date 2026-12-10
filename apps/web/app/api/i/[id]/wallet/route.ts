import { InvoiceWalletRequest } from "@uchi/api"
import { prepareInvoiceWallet } from "@uchi/services"
import type { Address } from "viem"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { deviceForWrite } from "@/lib/server/session"

/** Pay from a wallet: a 10-minute hold for this browser and the one authorization the wallet signs. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (limited(req, "invoice-wallet", 10)) return problem(429, "slow-down")
  const b = await body(req, InvoiceWalletRequest)
  if (b instanceof Response) return b
  const { id } = await ctx.params
  const r = await prepareInvoiceWallet(db(), await deviceForWrite(), id, b.address as Address)
  return r ? json(r) : problem(404, "invoice")
}
