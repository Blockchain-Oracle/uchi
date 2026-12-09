import { addresses, billEscrowAbi } from "@uchi/chain"
import { TAKE_IT_BACK_AFTER_MS } from "@uchi/config"
import { can } from "@uchi/core"
import { applyChain, LaneBusy, loadPayment, readOrders, send } from "@uchi/services"
import type { Hex } from "viem"
import { json, limited, problem, sameOrigin } from "@/lib/server/api"
import { db, lanesReady } from "@/lib/server/db"

const lastTry = new Map<string, number>()

/**
 * Take it back from the public receipt: once the deadline has passed by a minute and the order is still held, the
 * web sends `refundExpired` from its relayer lane. The money can only go to the payer. The receipt shows Reclaimed
 * once the chain does.
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ slug: string }> },
): Promise<Response> {
  if (!sameOrigin(req)) return problem(403, "origin")
  if (limited(req, "reclaim", 6)) return problem(429, "slow-down")
  const { slug } = await ctx.params
  const row = await loadPayment(db(), { slug })
  if (!row) return problem(404, "receipt")
  const [order] = await readOrders([row.p.orderId as Hex])
  const deliverBy = (order?.deliverBy ?? 0) * 1000
  const verdict = can({
    action: "reclaim",
    facts: {
      chainHeld: order?.status === "held",
      now: Date.now() - TAKE_IT_BACK_AFTER_MS,
      deliverBy,
    },
  })
  if (!verdict.ok) return json({ kind: "condition", id: verdict.id, values: verdict.values })
  if (Date.now() - (lastTry.get(slug) ?? 0) < 60_000) return json({ kind: "started" })
  lastTry.set(slug, Date.now())
  await lanesReady()
  const paymentId = row.p.id
  void send(
    db(),
    "relayer",
    {
      to: addresses.billEscrow,
      abi: billEscrowAbi,
      functionName: "refundExpired",
      args: [row.p.orderId as Hex],
    },
    { purpose: "reclaim", subject: paymentId },
  )
    .then(async (sent) => {
      if (sent.status === "mined") {
        await db().transaction((tx) =>
          applyChain(tx, paymentId, "reclaimed", { reclaimTx: sent.hash, endedAt: new Date() }),
        )
      }
    })
    .catch((e: unknown) => {
      // a busy lane is retried by the next press (a minute later); either way it is logged, never silent
      if (e instanceof LaneBusy) lastTry.delete(slug)
      console.error("receipt reclaim", e instanceof Error ? e.message : e)
    })
  return json({ kind: "started" })
}
