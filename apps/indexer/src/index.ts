import { ponder } from "ponder:registry"
import { accountCreated, escrowEvent, escrowOrder, tokenTransfer, userOpEvent } from "ponder:schema"

const lower = (a: string) => a.toLowerCase() as `0x${string}`

type Where = {
  transaction: { hash: `0x${string}` }
  log: { logIndex: number }
  block: { number: bigint; timestamp: bigint }
}

/** One row per escrow event, in chain order, for the worker's tail. */
const eventRow = (event: Where, orderId: `0x${string}`, kind: string) => ({
  id: `${event.transaction.hash}-${event.log.logIndex}`,
  orderId: lower(orderId),
  kind,
  block: event.block.number,
  logIndex: event.log.logIndex,
  tx: event.transaction.hash,
  timestamp: event.block.timestamp,
})

ponder.on("BillEscrow:OrderFunded", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(escrowOrder)
    .values({
      orderId: lower(a.orderId),
      payer: lower(a.payer),
      linkId: lower(a.linkId),
      recipientHash: lower(a.recipientHash),
      amount: a.amount,
      deliverBy: BigInt(a.deliverBy),
      status: "held",
      fundedTx: event.transaction.hash,
      fundedBlock: event.block.number,
    })
    .onConflictDoNothing()
  await context.db
    .insert(escrowEvent)
    .values(eventRow(event, a.orderId, "funded"))
    .onConflictDoNothing()
})

ponder.on("BillEscrow:OrderReleased", async ({ event, context }) => {
  await context.db.update(escrowOrder, { orderId: lower(event.args.orderId) }).set({
    status: "released",
    releasedTx: event.transaction.hash,
    proofHash: lower(event.args.proofHash),
  })
  await context.db
    .insert(escrowEvent)
    .values(eventRow(event, event.args.orderId, "released"))
    .onConflictDoNothing()
})

ponder.on("BillEscrow:OrderRefunded", async ({ event, context }) => {
  await context.db.update(escrowOrder, { orderId: lower(event.args.orderId) }).set({
    status: "refunded",
    refundedTx: event.transaction.hash,
    refundReason: Number(event.args.reason),
  })
  await context.db
    .insert(escrowEvent)
    .values(eventRow(event, event.args.orderId, "refunded"))
    .onConflictDoNothing()
})

ponder.on("BillEscrow:OrderReclaimed", async ({ event, context }) => {
  await context.db.update(escrowOrder, { orderId: lower(event.args.orderId) }).set({
    status: "reclaimed",
    reclaimedTx: event.transaction.hash,
    reclaimCaller: lower(event.args.caller),
  })
  await context.db
    .insert(escrowEvent)
    .values(eventRow(event, event.args.orderId, "reclaimed"))
    .onConflictDoNothing()
})

ponder.on("BillEscrow:DeliveredOrderRefunded", async ({ event, context }) => {
  await context.db
    .insert(escrowEvent)
    .values(eventRow(event, event.args.orderId, "refunded_after_delivery"))
    .onConflictDoNothing()
})

ponder.on("AccountFactory:AccountCreated", async ({ event, context }) => {
  await context.db
    .insert(accountCreated)
    .values({
      address: lower(event.args.account),
      keyId: lower(event.args.keyId),
      block: event.block.number,
      tx: event.transaction.hash,
    })
    .onConflictDoNothing()
})

ponder.on("EntryPoint:UserOperationEvent", async ({ event, context }) => {
  await context.db
    .insert(userOpEvent)
    .values({
      userOpHash: lower(event.args.userOpHash),
      sender: lower(event.args.sender),
      success: event.args.success,
      actualGasCost: event.args.actualGasCost,
      block: event.block.number,
      logIndex: event.log.logIndex,
      tx: event.transaction.hash,
    })
    .onConflictDoNothing()
})

ponder.on("Tusd8:Transfer", async ({ event, context }) => {
  await context.db
    .insert(tokenTransfer)
    .values({
      id: `${event.transaction.hash}-${event.log.logIndex}`,
      from: lower(event.args.from),
      to: lower(event.args.to),
      value: event.args.value,
      block: event.block.number,
      logIndex: event.log.logIndex,
      tx: event.transaction.hash,
      timestamp: event.block.timestamp,
    })
    .onConflictDoNothing()
})
