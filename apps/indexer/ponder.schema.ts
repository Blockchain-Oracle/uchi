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
