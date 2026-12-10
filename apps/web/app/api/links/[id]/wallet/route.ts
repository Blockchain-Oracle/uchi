import { WalletPrepareRequest } from "@uchi/api"
import { prepareWallet } from "@uchi/services"
import type { Address } from "viem"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { deviceForWrite } from "@/lib/server/session"

/**
 * Pay a link from a wallet: the lease, a quote naming the wallet as payer, and the one message it signs. This browser
 * becomes the one entitled to the token (D-S04-5); nothing is sent until it signs.
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (limited(req, "link-wallet", 10)) return problem(429, "slow-down")
  const b = await body(req, WalletPrepareRequest)
  if (b instanceof Response) return b
  const { id } = await ctx.params
  const r = await prepareWallet(db(), await deviceForWrite(), id, b.previewId, b.address as Address)
  if (!r) return problem(404, "link")
  if (r.kind === "missing") return problem(404, "preview")
  return json(r)
}
