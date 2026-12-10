/**
 * The worker's 15-second sweep (acceptance/S02.md D-S02-13, D-S02-16): the chain is the truth. It follows every
 * operation still being sent, reads every open order on chain, gives the money back the moment `deliverBy` passes,
 * and wakes payments whose next step is due. The minute's upkeep raises alarms and, on the test network, moves
 * settlement's surplus back to the treasury so starter grants keep coming.
 */
import { addresses, billEscrowAbi } from "@uchi/chain"
import {
  AEVUM_NATIVE_SYMBOL,
  ALARM_FLOORS,
  PROVIDERS_ON,
  SETTLEMENT_KEEP_USD,
  SPONSORSHIP_TTL_MS,
  STARTER_USD,
  UCHI_ADDRESSES,
} from "@uchi/config"
import { formatNaira, formatUsd, koboFromProvider } from "@uchi/core"
import { attempt, type Db, escrowOrder, payment, starterGrant, userOp, userOpEvent } from "@uchi/db"
import { and, eq, inArray, isNull, lt, or } from "drizzle-orm"
import { type Address, erc20Abi, formatEther, type Hex } from "viem"
import { entryPoint07Abi } from "viem/account-abstraction"
import { dropStaleJoins, resumeDeletions, settleAccountOperation } from "./account.ts"
import { requeueAgentWork } from "./agent-pay.ts"
import { dropStaleAllowances, settleAgentOperation } from "./agents.ts"
import { raiseAlarm, resolveAlarm } from "./alarms.ts"
import { requeueAutoWork, settleAutoOperation } from "./autotopup.ts"
import { cardRefundable } from "./card-follow.ts"
import { settleCardOperation } from "./cards.ts"
import { accountNonce, balanceOf, getUserOpReceipt, publicClient, readOrders } from "./chain.ts"
import { followInvoiceInboxes } from "./invoice-inbox.ts"
import {
  dropStaleInvoiceLeases,
  followInvoiceRelays,
  followInvoiceWallets,
  reconcileInvoices,
  settleInvoiceOp,
} from "./invoices.ts"
import { enqueue, QUEUES } from "./jobs.ts"
import { LANES, LaneBusy, laneAddress, Refused, send, stoppedLanes } from "./lanes.ts"
import { followWalletFunding } from "./links.ts"
import { dropStaleOperations, settleUserOp } from "./pay.ts"
import { paybeta, paybetaFloatKobo } from "./paybeta.ts"
import { applyChain } from "./payments.ts"
import { probePaybeta, probeVtpass } from "./provider-health.ts"
import { settleSend } from "./send.ts"
import { vtpass } from "./vtpass.ts"

const OPEN = ["held", "sent", "taking_longer", "unresolved", "delivered", "refunding"] as const

/** Operations still being sent: their outcome from the indexer's event, or the bundler's receipt. */
async function followOperations(db: Db) {
  const sending = await db.select().from(userOp).where(eq(userOp.status, "sending"))
  for (const op of sending) {
    // a send has no payment or card: its receipt settles it, or its nonce never moving fails it
    if (op.purpose === "send") {
      const r = await getUserOpReceipt(op.hash as Hex).catch(() => null)
      if (r)
        await settleSend(db, op.hash, { success: r.success, txHash: r.receipt.transactionHash })
      else if (
        Date.now() - (op.sentAt?.getTime() ?? op.createdAt.getTime()) >
        SPONSORSHIP_TTL_MS + 60_000
      ) {
        const o = op.op as { sender: Address; nonce: Hex }
        const nonce = await accountNonce(o.sender).catch(() => null)
        if (nonce !== null && nonce === BigInt(o.nonce))
          await settleSend(db, op.hash, { success: false, txHash: "" })
      }
      continue
    }
    // an AI app's allowance (Allow, Change, Stop): its receipt settles it, or its nonce never moving fails it
    // (Codex #3: a page closed during the wait still ends Allowed or Didn't go through)
    if (op.agentAllowanceId) {
      const r = await getUserOpReceipt(op.hash as Hex).catch(() => null)
      if (r)
        await settleAgentOperation(db, op.hash, {
          success: r.success,
          txHash: r.receipt.transactionHash,
        })
      else if (
        Date.now() - (op.sentAt?.getTime() ?? op.createdAt.getTime()) >
        SPONSORSHIP_TTL_MS + 60_000
      ) {
        const o = op.op as { sender: Address; nonce: Hex }
        const nonce = await accountNonce(o.sender).catch(() => null)
        if (nonce !== null && nonce === BigInt(o.nonce))
          await settleAgentOperation(db, op.hash, { success: false, txHash: "" })
      }
      continue
    }
    // an S06 operation (auto top-up, a device, the account's deletion): its receipt settles it, or its nonce never
    // moving fails it
    if (op.subject) {
      const settle = (o: { success: boolean; txHash: string }) =>
        op.purpose.startsWith("auto-")
          ? settleAutoOperation(db, op.hash, o)
          : op.purpose.startsWith("invoice-")
            ? settleInvoiceOp(db, op.hash, o)
            : settleAccountOperation(db, op.hash, o)
      const r = await getUserOpReceipt(op.hash as Hex).catch(() => null)
      if (r) await settle({ success: r.success, txHash: r.receipt.transactionHash })
      else if (
        Date.now() - (op.sentAt?.getTime() ?? op.createdAt.getTime()) >
        SPONSORSHIP_TTL_MS + 60_000
      ) {
        const o = op.op as { sender: Address; nonce: Hex }
        const nonce = await accountNonce(o.sender).catch(() => null)
        if (nonce !== null && nonce === BigInt(o.nonce))
          await settle({ success: false, txHash: "" })
      }
      continue
    }
    // a card's operation has its own follow-up
    if (op.cardId) {
      const r = await getUserOpReceipt(op.hash as Hex).catch(() => null)
      if (r)
        await settleCardOperation(db, op.hash, {
          success: r.success,
          txHash: r.receipt.transactionHash,
        })
      continue
    }
    const [event] = await db
      .select()
      .from(userOpEvent)
      .where(eq(userOpEvent.userOpHash, op.hash.toLowerCase() as Hex))
      .catch(() => [])
    if (event) {
      await settleUserOp(db, op.hash, { success: event.success, txHash: event.tx })
      continue
    }
    const r = await getUserOpReceipt(op.hash as Hex).catch(() => null)
    if (r) {
      await settleUserOp(db, op.hash, { success: r.success, txHash: r.receipt.transactionHash })
      continue
    }
    // past its sponsorship and its nonce never moved: it will never be included
    const age = Date.now() - (op.sentAt?.getTime() ?? op.createdAt.getTime())
    if (age > SPONSORSHIP_TTL_MS + 60_000) {
      const o = op.op as { sender: Address; nonce: Hex }
      const nonce = await accountNonce(o.sender).catch(() => null)
      if (nonce !== null && nonce === BigInt(o.nonce)) {
        await settleUserOp(db, op.hash, { success: false, txHash: "" })
      }
    }
  }
}

/** Every open order, read on chain; what the chain says is recorded, and the deadline gives the money back. */
async function readOpenOrders(db: Db, now: number) {
  const open = await db
    .select()
    .from(payment)
    .where(inArray(payment.status, [...OPEN]))
  for (let i = 0; i < open.length; i += 100) {
    const batch = open.slice(i, i + 100)
    const orders = await readOrders(batch.map((p) => p.orderId as Hex))
    for (const [j, p] of batch.entries()) {
      const o = orders[j]
      if (!o) continue
      if (o.status !== "held" && o.status !== "none") {
        if (o.status !== p.chain) {
          const [ix] = await db
            .select()
            .from(escrowOrder)
            .where(eq(escrowOrder.orderId, p.orderId.toLowerCase() as Hex))
            .catch(() => [])
          await db.transaction((tx) =>
            applyChain(tx, p.id, o.status, {
              endedAt: new Date(),
              ...(o.status === "released" && ix?.releasedTx ? { releaseTx: ix.releasedTx } : {}),
              ...(o.status === "refunded" && ix?.refundedTx ? { refundTx: ix.refundedTx } : {}),
              ...(o.status === "reclaimed" && ix?.reclaimedTx ? { reclaimTx: ix.reclaimedTx } : {}),
            }),
          )
          if (o.status === "refunded" || o.status === "reclaimed") {
            await enqueue(QUEUES.lateCheck, { paymentId: p.id }, { singletonKey: p.id })
          }
        }
        continue
      }
      if (o.status === "held" && now / 1000 >= o.deliverBy)
        await reclaim(db, p.id, p.orderId as Hex)
    }
  }
}

async function reclaim(db: Db, paymentId: string, orderId: Hex) {
  try {
    const sent = await send(
      db,
      "refunder",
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
    }
  } catch (e) {
    if (e instanceof Refused || e instanceof LaneBusy) return // read again next sweep
    throw e
  }
}

/** Payments whose next step is due but have no job waiting (a restart, a lost job): wake them. */
async function wakeDue(db: Db, now: number) {
  const due = await db
    .select({ id: payment.id })
    .from(payment)
    .leftJoin(attempt, and(eq(attempt.paymentId, payment.id), eq(attempt.live, true)))
    .where(
      and(
        inArray(payment.status, ["held", "sent", "taking_longer", "delivered", "refunding"]),
        eq(payment.chain, "held"),
        or(
          isNull(attempt.id),
          isNull(attempt.nextCheckAt),
          lt(attempt.nextCheckAt, new Date(now - 30_000)),
        ),
        lt(payment.updatedAt, new Date(now - 30_000)),
      ),
    )
  for (const p of due) await enqueue(QUEUES.fulfil, { paymentId: p.id }, { singletonKey: p.id })
  const grants = await db
    .select({ id: starterGrant.id })
    .from(starterGrant)
    .where(
      and(eq(starterGrant.status, "reserved"), lt(starterGrant.createdAt, new Date(now - 30_000))),
    )
  for (const g of grants) await enqueue(QUEUES.starter, { grantId: g.id }, { singletonKey: g.id })
}

export async function sweep(db: Db, now = Date.now()): Promise<void> {
  await dropStaleOperations(db)
  await dropStaleAllowances(db)
  await followOperations(db)
  await requeueAgentWork(db, now)
  await requeueAutoWork(db, now)
  await resumeDeletions(db)
  await dropStaleJoins(db)
  await followWalletFunding(db, now)
  // invoices: the chain's paid and cancelled applied, wallet payments followed, payers' holds that ran out let go
  await reconcileInvoices(db).catch((e) => console.error("invoice reconcile", e))
  await followInvoiceWallets(db, now)
  await followInvoiceInboxes(db, now).catch((e) => console.error("invoice inboxes", e))
  await followInvoiceRelays(db, now)
  await dropStaleInvoiceLeases(db, now)
  await readOpenOrders(db, now)
  await wakeDue(db, now)
}

/** Every minute: alarms, and the test network's money loop. */
export async function upkeep(db: Db): Promise<void> {
  const client = publicClient()
  const settlement = UCHI_ADDRESSES.settlement as Address
  const treasury = UCHI_ADDRESSES.treasury as Address
  const [settled, pool, deposit, approval] = await Promise.all([
    balanceOf(settlement),
    balanceOf(treasury),
    client.readContract({
      address: addresses.entryPoint,
      abi: entryPoint07Abi,
      functionName: "balanceOf",
      args: [addresses.paymaster],
    }),
    client.readContract({
      address: addresses.tusd8,
      abi: erc20Abi,
      functionName: "allowance",
      args: [settlement, addresses.billEscrow],
    }),
  ])

  // the money loop: settlement keeps its reserve (at least what card purchases may still be refunded) and gives the
  // rest back to the treasury
  const refundable = await cardRefundable(db)
  const keep = refundable > SETTLEMENT_KEEP_USD ? refundable : SETTLEMENT_KEEP_USD
  if (settled > keep) {
    await send(
      db,
      "settlement",
      {
        to: addresses.tusd8,
        abi: erc20Abi,
        functionName: "transfer",
        args: [treasury, settled - keep],
      },
      { purpose: "refill" },
    ).catch((e) => {
      if (!(e instanceof LaneBusy)) throw e
    })
  }

  const check = async (kind: string, low: boolean, message: string) => {
    if (low) await raiseAlarm(db, kind, message)
    else await resolveAlarm(db, kind)
  }
  await check(
    "reserve-low",
    settled < ALARM_FLOORS.reserveUsd,
    `Refund reserve holds ${formatUsd(settled)}`,
  )
  await check(
    "reserve-approval-low",
    approval < ALARM_FLOORS.reserveApprovalUsd,
    `BillEscrow may pull ${formatUsd(approval)} from the reserve`,
  )
  await check(
    "paymaster-deposit-low",
    deposit < ALARM_FLOORS.paymasterDepositWei,
    `Paymaster deposit ${formatEther(deposit)} ${AEVUM_NATIVE_SYMBOL}`,
  )
  await check(
    "starter-pool-low",
    pool < STARTER_USD * 3n,
    `Treasury holds ${formatUsd(pool)}: under three grants`,
  )
  // the worker's lanes and the gateway's four card relayers (the gateway holds those keys; their addresses are public)
  const senders = [
    ...(Object.keys(LANES) as (keyof typeof LANES)[]).map(
      (name) => [name, laneAddress(name)] as const,
    ),
    ...(["cardRelayer1", "cardRelayer2", "cardRelayer3", "cardRelayer4"] as const).map(
      (name) => [name, UCHI_ADDRESSES[name] as Address] as const,
    ),
  ]
  for (const [name, address] of senders) {
    const gas = await client.getBalance({ address }).catch(() => null)
    if (gas !== null)
      await check(
        `gas-low:${name}`,
        gas < ALARM_FLOORS.keyGasWei,
        `${name} has ${formatEther(gas)} ${AEVUM_NATIVE_SYMBOL} of gas`,
      )
  }
  const float = await vtpass().balance()
  const raw = (float?.body as { contents?: { balance?: string | number } } | null)?.contents
    ?.balance
  if (raw !== undefined) {
    const kobo = koboFromProvider(typeof raw === "number" ? raw : raw.replace(/,/g, ""))
    await check(
      "vtpass-float-low",
      kobo < ALARM_FLOORS.vtpassFloatKobo,
      `VTpass float ${formatNaira(kobo)}`,
    )
  }
  if (PROVIDERS_ON.paybeta) {
    const wallet = paybetaFloatKobo(
      await paybeta()
        .balance()
        .catch(() => null),
    )
    if (wallet !== null)
      await check(
        "paybeta-float-low",
        wallet < ALARM_FLOORS.paybetaFloatKobo,
        `Paybeta wallet ${formatNaira(wallet)}`,
      )
  }
  // each provider's own system: one name check on its test meter a minute keeps its "-down" alarm true
  await probeVtpass(db).catch(() => undefined)
  await probePaybeta(db).catch(() => undefined)
  const stopped = await stoppedLanes(db)
  await check("lanes-stopped", stopped.length > 0, `Stopped lanes: ${stopped.join(", ")}`)
}
