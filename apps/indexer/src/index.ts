import { ponder } from "ponder:registry"
import {
  accountCreated,
  allowanceEvent,
  cardHoldEvent,
  escrowEvent,
  escrowOrder,
  invoiceChainEvent,
  tokenTransfer,
  userOpEvent,
} from "ponder:schema"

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

// ------------------------------------------------------------------ the card: holds and allowances

const at = (event: Where) => ({
  id: `${event.transaction.hash}-${event.log.logIndex}`,
  block: event.block.number,
  logIndex: event.log.logIndex,
  tx: event.transaction.hash,
  timestamp: event.block.timestamp,
})

type HoldRow = {
  holdId?: `0x${string}`
  account?: `0x${string}`
  kind: string
  amount: bigint
  caller?: `0x${string}`
}
const holdRow = (event: Where, r: HoldRow) => ({
  ...at(event),
  holdId: r.holdId ? lower(r.holdId) : null,
  account: r.account ? lower(r.account) : null,
  kind: r.kind,
  amount: r.amount,
  caller: r.caller ? lower(r.caller) : null,
})

ponder.on("CardHolds:HoldPlaced", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(cardHoldEvent)
    .values(
      holdRow(event, { holdId: a.holdId, account: a.account, kind: "placed", amount: a.amount }),
    )
    .onConflictDoNothing()
})

ponder.on("CardHolds:HoldCaptured", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(cardHoldEvent)
    .values(holdRow(event, { holdId: a.holdId, kind: "captured", amount: a.amount }))
    .onConflictDoNothing()
})

ponder.on("CardHolds:HoldReturned", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(cardHoldEvent)
    .values(holdRow(event, { holdId: a.holdId, kind: "returned", amount: a.amount }))
    .onConflictDoNothing()
})

ponder.on("CardHolds:HoldReclaimed", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(cardHoldEvent)
    .values(
      holdRow(event, { holdId: a.holdId, kind: "reclaimed", amount: a.amount, caller: a.caller }),
    )
    .onConflictDoNothing()
})

ponder.on("CardHolds:CaptureRefunded", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(cardHoldEvent)
    .values(holdRow(event, { holdId: a.holdId, kind: "refunded", amount: a.amount }))
    .onConflictDoNothing()
})

ponder.on("CardHolds:OwedRecorded", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(cardHoldEvent)
    .values(holdRow(event, { account: a.account, kind: "owed", amount: a.amount }))
    .onConflictDoNothing()
})

ponder.on("CardHolds:OwedPaid", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(cardHoldEvent)
    .values(
      holdRow(event, { account: a.account, kind: "owed_paid", amount: a.amount, caller: a.payer }),
    )
    .onConflictDoNothing()
})

ponder.on("CardHolds:OwedCleared", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(cardHoldEvent)
    .values(holdRow(event, { account: a.account, kind: "owed_cleared", amount: a.amount }))
    .onConflictDoNothing()
})

ponder.on("CardHolds:PaidOwedRefunded", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(cardHoldEvent)
    .values(holdRow(event, { account: a.account, kind: "owed_refunded", amount: a.amount }))
    .onConflictDoNothing()
})

type AllowanceRow = {
  allowanceId: `0x${string}`
  kind: string
  ref?: `0x${string}`
  amount?: bigint
  periodIndex?: bigint
}
const allowanceRow = (event: Where, r: AllowanceRow) => ({
  ...at(event),
  allowanceId: lower(r.allowanceId),
  kind: r.kind,
  ref: r.ref ? lower(r.ref) : null,
  amount: r.amount ?? 0n,
  periodIndex: r.periodIndex ?? null,
})

ponder.on("Allowances:AllowanceApproved", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(allowanceEvent)
    .values(
      allowanceRow(event, { allowanceId: a.allowanceId, kind: "approved", amount: a.capPerPeriod }),
    )
    .onConflictDoNothing()
})

ponder.on("Allowances:AllowanceSpent", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(allowanceEvent)
    .values(
      allowanceRow(event, {
        allowanceId: a.allowanceId,
        kind: "spent",
        ref: a.ref,
        amount: a.amount,
        periodIndex: a.periodIndex,
      }),
    )
    .onConflictDoNothing()
})

ponder.on("Allowances:AllowanceCredited", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(allowanceEvent)
    .values(
      allowanceRow(event, {
        allowanceId: a.allowanceId,
        kind: "credited",
        ref: a.ref,
        amount: a.amount,
        periodIndex: a.periodIndex,
      }),
    )
    .onConflictDoNothing()
})

ponder.on("Allowances:CreditAfterPeriod", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(allowanceEvent)
    .values(
      allowanceRow(event, {
        allowanceId: a.allowanceId,
        kind: "credit_after_period",
        ref: a.ref,
        amount: a.amount,
        periodIndex: a.periodIndex,
      }),
    )
    .onConflictDoNothing()
})

ponder.on("Allowances:AllowanceRevoked", async ({ event, context }) => {
  await context.db
    .insert(allowanceEvent)
    .values(allowanceRow(event, { allowanceId: event.args.allowanceId, kind: "revoked" }))
    .onConflictDoNothing()
})

ponder.on("Allowances:AllowanceClosed", async ({ event, context }) => {
  await context.db
    .insert(allowanceEvent)
    .values(allowanceRow(event, { allowanceId: event.args.allowanceId, kind: "closed" }))
    .onConflictDoNothing()
})

// ---- invoices (S06b)

const invoiceRow = (
  event: Where,
  r: {
    kind: string
    issuer: `0x${string}`
    invoiceId?: `0x${string}`
    payer?: `0x${string}`
    amount?: bigint
    replacedBy?: `0x${string}`
    epoch?: bigint
  },
) => ({
  id: `${event.transaction.hash}-${event.log.logIndex}`,
  invoiceId: r.invoiceId ? lower(r.invoiceId) : null,
  issuer: lower(r.issuer),
  kind: r.kind,
  payer: r.payer ? lower(r.payer) : null,
  amount: r.amount ?? null,
  replacedBy: r.replacedBy ? lower(r.replacedBy) : null,
  epoch: r.epoch ?? null,
  block: event.block.number,
  logIndex: event.log.logIndex,
  tx: event.transaction.hash,
  timestamp: event.block.timestamp,
})

ponder.on("Invoices:InvoicePaid", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(invoiceChainEvent)
    .values(
      invoiceRow(event, {
        kind: "paid",
        invoiceId: a.id,
        issuer: a.issuer,
        payer: a.payer,
        amount: a.amount,
      }),
    )
    .onConflictDoNothing()
})

ponder.on("Invoices:InvoiceCancelled", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(invoiceChainEvent)
    .values(
      invoiceRow(event, {
        kind: "cancelled",
        invoiceId: a.id,
        issuer: a.issuer,
        replacedBy: a.replacedBy,
      }),
    )
    .onConflictDoNothing()
})

ponder.on("Invoices:InvoicePublished", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(invoiceChainEvent)
    .values(invoiceRow(event, { kind: "published", invoiceId: a.id, issuer: a.issuer }))
    .onConflictDoNothing()
})

ponder.on("Invoices:EpochBumped", async ({ event, context }) => {
  const a = event.args
  await context.db
    .insert(invoiceChainEvent)
    .values(invoiceRow(event, { kind: "epoch", issuer: a.issuer, epoch: a.epoch }))
    .onConflictDoNothing()
})
