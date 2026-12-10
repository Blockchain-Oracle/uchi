// Read by the app and the worker through the `ponder` views schema (packages/db/src/ponder-views.ts).
import { index, onchainTable } from "ponder"

export const escrowOrder = onchainTable("escrow_order", (t) => ({
  orderId: t.hex().primaryKey(),
  payer: t.hex().notNull(),
  linkId: t.hex().notNull(),
  recipientHash: t.hex().notNull(),
  amount: t.bigint().notNull(),
  deliverBy: t.bigint().notNull(),
  status: t.text().notNull(),
  fundedTx: t.hex().notNull(),
  fundedBlock: t.bigint().notNull(),
  releasedTx: t.hex(),
  proofHash: t.hex(),
  refundedTx: t.hex(),
  refundReason: t.integer(),
  reclaimedTx: t.hex(),
  reclaimCaller: t.hex(),
}))

export const escrowEvent = onchainTable(
  "escrow_event",
  (t) => ({
    id: t.text().primaryKey(),
    orderId: t.hex().notNull(),
    kind: t.text().notNull(),
    block: t.bigint().notNull(),
    logIndex: t.integer().notNull(),
    tx: t.hex().notNull(),
    timestamp: t.bigint().notNull(),
  }),
  (table) => ({
    byPosition: index().on(table.block, table.logIndex),
    byOrder: index().on(table.orderId),
  }),
)

export const userOpEvent = onchainTable(
  "user_op_event",
  (t) => ({
    userOpHash: t.hex().primaryKey(),
    sender: t.hex().notNull(),
    success: t.boolean().notNull(),
    actualGasCost: t.bigint().notNull(),
    block: t.bigint().notNull(),
    logIndex: t.integer().notNull(),
    tx: t.hex().notNull(),
  }),
  (table) => ({ bySender: index().on(table.sender) }),
)

export const accountCreated = onchainTable("account_created", (t) => ({
  address: t.hex().primaryKey(),
  keyId: t.hex().notNull(),
  block: t.bigint().notNull(),
  tx: t.hex().notNull(),
}))

export const tokenTransfer = onchainTable(
  "token_transfer",
  (t) => ({
    id: t.text().primaryKey(),
    from: t.hex().notNull(),
    to: t.hex().notNull(),
    value: t.bigint().notNull(),
    block: t.bigint().notNull(),
    logIndex: t.integer().notNull(),
    tx: t.hex().notNull(),
    timestamp: t.bigint().notNull(),
  }),
  (table) => ({ byFrom: index().on(table.from), byTo: index().on(table.to) }),
)

/**
 * Every card hold event in chain order: placed, captured, returned, reclaimed (anyone may send an expired hold back),
 * refunded, and what an account owes. The worker reads it to know who moved a hold it didn't move itself.
 */
export const cardHoldEvent = onchainTable(
  "card_hold_event",
  (t) => ({
    id: t.text().primaryKey(),
    holdId: t.hex(),
    account: t.hex(),
    kind: t.text().notNull(),
    amount: t.bigint().notNull(),
    caller: t.hex(),
    block: t.bigint().notNull(),
    logIndex: t.integer().notNull(),
    tx: t.hex().notNull(),
    timestamp: t.bigint().notNull(),
  }),
  (table) => ({
    byHold: index().on(table.holdId),
    byAccount: index().on(table.account),
  }),
)

/** Every allowance event: approved, spent (a hold or a bill), credited back, revoked, closed. */
export const allowanceEvent = onchainTable(
  "allowance_event",
  (t) => ({
    id: t.text().primaryKey(),
    allowanceId: t.hex().notNull(),
    kind: t.text().notNull(),
    ref: t.hex(),
    amount: t.bigint().notNull(),
    periodIndex: t.bigint(),
    block: t.bigint().notNull(),
    logIndex: t.integer().notNull(),
    tx: t.hex().notNull(),
    timestamp: t.bigint().notNull(),
  }),
  (table) => ({ byAllowance: index().on(table.allowanceId) }),
)

/**
 * Every Invoices event (acceptance/S06b.md D-S06b-7): paid (who paid, how much), cancelled (in the issuer's own
 * namespace, and by which corrected copy), published, and an issuer's epoch bump. The worker reconciles each open
 * invoice from these rows by state, with the transaction and time the timeline shows.
 */
export const invoiceChainEvent = onchainTable(
  "invoice_chain_event",
  (t) => ({
    id: t.text().primaryKey(),
    invoiceId: t.hex(),
    issuer: t.hex().notNull(),
    kind: t.text().notNull(),
    payer: t.hex(),
    amount: t.bigint(),
    replacedBy: t.hex(),
    epoch: t.bigint(),
    block: t.bigint().notNull(),
    logIndex: t.integer().notNull(),
    tx: t.hex().notNull(),
    timestamp: t.bigint().notNull(),
  }),
  (table) => ({
    byInvoice: index().on(table.invoiceId),
    byIssuer: index().on(table.issuer),
  }),
)
