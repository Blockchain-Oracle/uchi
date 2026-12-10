import { TAKE_IT_BACK_AFTER_MS } from "@uchi/config"
import { can } from "@uchi/core"
import { enqueue, loadPayment, QUEUES, readOrders } from "@uchi/services"
import type { Hex } from "viem"
import { json, limited, problem, sameOrigin } from "@/lib/server/api"
import { db } from "@/lib/server/db"

const lastTry = new Map<string, number>()

/**
 * Take it back from the public receipt: once the deadline has passed by a minute and the order is still held, the
 * worker sends `refundExpired` from its relayer lane (queued here, so a web deploy never cuts it short). The money can only go to the payer. The receipt shows Reclaimed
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
  await enqueue(
    QUEUES.relay,
    { kind: "reclaim-bill", id: row.p.id },
    { singletonKey: `reclaim:${row.p.id}` },
  )
  return json({ kind: "started" })
}
