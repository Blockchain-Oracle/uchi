import { purchase, purchaseStep } from "@uchi/db"
import { enqueue, QUEUES } from "@uchi/services"
import { and, eq } from "drizzle-orm"
import { json, limited, problem, sameOrigin } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

const lastTry = new Map<string, number>()

/**
 * Take it back: once a hold's date has passed and nobody settled it, `releaseExpired` (anyone may call it) sends the
 * money back to the account. The worker sends it from its relayer lane (queued here); its follow-up then shows Back to you.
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
  // the same step the worker's follow-up would take, so the page shows Back to you at once and it's never sent twice
  await db()
    .insert(purchaseStep)
    .values({
      purchaseId: id,
      kind: "release_expired",
      amount: p.held,
      ref: `${p.issuerToken}:expired`,
    })
    .onConflictDoNothing()
  await enqueue(QUEUES.relay, { kind: "reclaim-card", id }, { singletonKey: `reclaim:${id}` })
  return json({ kind: "started" })
}
