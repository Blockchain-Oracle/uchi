import { WalletSubmitRequest } from "@uchi/api"
import { submitWallet } from "@uchi/services"
import type { Hex } from "viem"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { currentDevice } from "@/lib/server/session"

/** The wallet's signature: checked, saved, then sent by the worker's relayer (Codex #6). Only the asking browser. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const b = await body(req, WalletSubmitRequest)
  if (b instanceof Response) return b
  const device = await currentDevice()
  if (!device) return problem(403, "device")
  const { id } = await ctx.params
  const r = await submitWallet(db(), device, id, b.paymentId, b.signature as Hex)
  if (!r) return problem(404, "payment")
  return json(r)
}
