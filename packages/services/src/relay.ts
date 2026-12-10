/**
 * The relayer lane's work, all in the worker (acceptance/S04.md, Codex #1, #6): a wallet's pay-link funding, the
 * public "take it back" for a bill or a card purchase, and an AI app's pay and stop signed with its own key (S05). The web only queues these, so a web deploy never cuts a send
 * short, and the worker's sweep can pick up anything a lost answer left behind.
 */
import { addresses, billEscrowAbi, cardHoldsAbi } from "@uchi/chain"
import { type Db, purchase, purchaseStep } from "@uchi/db"
import { eq } from "drizzle-orm"
import type { Hex } from "viem"
import { agentPayWork } from "./agent-pay.ts"
import { agentStopWork } from "./agents.ts"
import { autoRunWork } from "./autotopup.ts"
import { readOrders } from "./chain.ts"
import { invoiceInboxWork } from "./invoice-inbox.ts"
import { invoiceAccountWork, invoicePublishWork, invoiceWalletWork } from "./invoices.ts"
import { enqueue, QUEUES } from "./jobs.ts"
import { Refused, send } from "./lanes.ts"
import { fundFromWallet } from "./links.ts"
import { applyChain, loadPayment } from "./payments.ts"

export type RelayJob = {
  kind:
    | "fund-wallet"
    | "reclaim-bill"
    | "reclaim-card"
    | "agent-pay"
    | "agent-stop"
    | "auto-run"
    | "invoice-wallet"
    | "invoice-account"
    | "invoice-publish"
    | "invoice-inbox"
    | "invoice-inbox-sweep"
  id: string
}

export async function relay(db: Db, job: RelayJob): Promise<void> {
  if (job.kind === "fund-wallet") return fundFromWallet(db, job.id)
  if (job.kind === "agent-pay") return agentPayWork(db, job.id)
  if (job.kind === "agent-stop") return agentStopWork(db, job.id)
  if (job.kind === "auto-run") return autoRunWork(db, job.id)
  if (job.kind === "reclaim-bill") return reclaimBill(db, job.id)
  // an invoice paid from a wallet, an issuer's account made, a corrected copy published (S06b)
  if (job.kind === "invoice-wallet") return invoiceWalletWork(db, job.id)
  if (job.kind === "invoice-account") return invoiceAccountWork(db, job.id)
  if (job.kind === "invoice-publish") return invoicePublishWork(db, job.id)
  // an invoice paid by plain transfer to its own address, and what arrived after it couldn't be paid (S07)
  if (job.kind === "invoice-inbox") return invoiceInboxWork(db, job.id, "pay")
  if (job.kind === "invoice-inbox-sweep") return invoiceInboxWork(db, job.id, "sweep")
  return reclaimPurchase(db, job.id)
}

/** `refundExpired` for a held bill past its deadline: the money can only go back to the payer. */
async function reclaimBill(db: Db, paymentId: string): Promise<void> {
  const row = await loadPayment(db, { id: paymentId })
  if (!row) return
  const orderId = row.p.orderId as Hex
  const [before] = await readOrders([orderId])
  if (before?.status === "held") {
    try {
      const sent = await send(
        db,
        "relayer",
        {
          to: addresses.billEscrow,
          abi: billEscrowAbi,
          functionName: "refundExpired",
          args: [orderId],
        },
        { purpose: "reclaim", subject: paymentId },
      )
      if (sent.status === "mined") {
        await db.transaction((tx) =>
          applyChain(tx, paymentId, "reclaimed", { reclaimTx: sent.hash, endedAt: new Date() }),
        )
        await enqueue(QUEUES.lateCheck, { paymentId }, { singletonKey: paymentId })
        return
      }
    } catch (e) {
      if (!(e instanceof Refused)) throw e
    }
  }
  // someone else took it back first, or the sweep will: the chain decides
  const [after] = await readOrders([orderId])
  if (after && after.status !== row.p.chain && after.status !== "none") {
    await db.transaction((tx) => applyChain(tx, paymentId, after.status, { endedAt: new Date() }))
  }
}

/** `releaseExpired` for a card hold past its date: the money goes back to the card's account. */
async function reclaimPurchase(db: Db, purchaseId: string): Promise<void> {
  const [p] = await db.select().from(purchase).where(eq(purchase.id, purchaseId))
  if (!p?.holdId) return
  const ref = `${p.issuerToken}:expired`
  await db
    .insert(purchaseStep)
    .values({ purchaseId, kind: "release_expired", amount: p.held, ref })
    .onConflictDoNothing()
  try {
    const sent = await send(
      db,
      "relayer",
      {
        to: addresses.cardHolds,
        abi: cardHoldsAbi,
        functionName: "releaseExpired",
        args: [p.holdId as Hex],
      },
      { purpose: "card-reclaim", subject: purchaseId },
    )
    if (sent.status === "mined") {
      await db
        .update(purchaseStep)
        .set({ tx: sent.hash, doneAt: new Date() })
        .where(eq(purchaseStep.ref, ref))
    }
  } catch (e) {
    if (!(e instanceof Refused)) throw e
  }
  // the follower reads the hold back either way (Back to you, with whoever's transaction did it)
  await enqueue(QUEUES.cardFollow, { purchaseId }, { singletonKey: purchaseId })
}
