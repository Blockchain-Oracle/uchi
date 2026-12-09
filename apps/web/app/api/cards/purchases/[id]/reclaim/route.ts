import { addresses, cardHoldsAbi } from "@uchi/chain"
import { purchase, purchaseStep } from "@uchi/db"
import { enqueue, LaneBusy, QUEUES, send } from "@uchi/services"
import { and, eq } from "drizzle-orm"
import type { Hex } from "viem"
import { json, limited, problem, sameOrigin } from "@/lib/server/api"
import { db, lanesReady } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

const lastTry = new Map<string, number>()

/**
 * Take it back: once a hold's date has passed and nobody settled it, `releaseExpired` (anyone may call it) sends the
 * money back to the account. The web sends it from its relayer lane; the worker's follow-up then shows Back to you.
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  if (!sameOrigin(req)) return problem(403, "origin")
  if (limited(req, "purchase-reclaim", 6)) return problem(429, "slow-down")
  const { id } = await ctx.params
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const [p] = await db()
    .select()
    .from(purchase)
    .where(and(eq(purchase.id, id), eq(purchase.accountId, v.accountId)))
  if (!p) return problem(404, "purchase")
  const open = p.status === "held" || p.status === "paid_some_held"
  if (!open || !p.expiresAt || p.expiresAt.getTime() > Date.now()) {
    return json({
      kind: "condition",
      id: "not-yet-reclaimable",
      values: { time: p.expiresAt?.toISOString() ?? "" },
    })
  }
  if (Date.now() - (lastTry.get(id) ?? 0) < 60_000) return json({ kind: "started" })
  lastTry.set(id, Date.now())
  await lanesReady()
  // the same step the worker's follow-up would take, so it shows Back to you and is never sent twice
  const ref = `${p.issuerToken}:expired`
  await db()
    .insert(purchaseStep)
    .values({ purchaseId: id, kind: "release_expired", amount: p.held, ref })
    .onConflictDoNothing()
  void send(
    db(),
    "relayer",
    {
      to: addresses.cardHolds,
      abi: cardHoldsAbi,
      functionName: "releaseExpired",
      args: [p.holdId as Hex],
    },
    { purpose: "card-reclaim", subject: id },
  )
    .then(async (sent) => {
      if (sent.status === "mined")
        await db()
          .update(purchaseStep)
          .set({ tx: sent.hash, doneAt: new Date() })
          .where(eq(purchaseStep.ref, ref))
      await enqueue(QUEUES.cardFollow, { purchaseId: id }, { singletonKey: id })
    })
    .catch((e: unknown) => {
      if (e instanceof LaneBusy) lastTry.delete(id)
      console.error("purchase reclaim", e instanceof Error ? e.message : e)
    })
  return json({ kind: "started" })
}
