/**
 * The indexer's tables, read through the stable views schema (`ponder`) that each new indexer build swaps in
 * atomically (research/s02-libraries.md §1f–§1g). Declared as existing views: drizzle-kit never creates them.
 * Column names follow apps/indexer/ponder.schema.ts (Ponder snake-cases every key; hex is lowercase text).
 */
import { bigint, boolean, integer, numeric, pgSchema, text } from "drizzle-orm/pg-core"

export const INDEXER_VIEWS_SCHEMA = "ponder"
export const ponderViews = pgSchema(INDEXER_VIEWS_SCHEMA)

const hex = (name: string) => text(name).$type<`0x${string}`>()
const big = (name: string) => numeric(name, { precision: 78, scale: 0, mode: "bigint" })

export const escrowOrder = ponderViews
  .view("escrow_order", {
    orderId: hex("order_id").notNull(),
    payer: hex("payer").notNull(),
    linkId: hex("link_id").notNull(),
    recipientHash: hex("recipient_hash").notNull(),
    amount: big("amount").notNull(),
    deliverBy: big("deliver_by").notNull(),
    status: text("status").notNull(),
    fundedTx: hex("funded_tx").notNull(),
    fundedBlock: big("funded_block").notNull(),
    releasedTx: hex("released_tx"),
    proofHash: hex("proof_hash"),
    refundedTx: hex("refunded_tx"),
    refundReason: integer("refund_reason"),
    reclaimedTx: hex("reclaimed_tx"),
    reclaimCaller: hex("reclaim_caller"),
  })
  .existing()

/** Every escrow event in chain order, for the worker's tail. */
export const escrowEvent = ponderViews
  .view("escrow_event", {
    id: text("id").notNull(),
    orderId: hex("order_id").notNull(),
    kind: text("kind").notNull(),
    block: big("block").notNull(),
    logIndex: integer("log_index").notNull(),
    tx: hex("tx").notNull(),
    timestamp: big("timestamp").notNull(),
  })
  .existing()

export const userOpEvent = ponderViews
  .view("user_op_event", {
    userOpHash: hex("user_op_hash").notNull(),
    sender: hex("sender").notNull(),
    success: boolean("success").notNull(),
    actualGasCost: big("actual_gas_cost").notNull(),
    block: big("block").notNull(),
    logIndex: integer("log_index").notNull(),
    tx: hex("tx").notNull(),
  })
  .existing()

export const accountCreated = ponderViews
  .view("account_created", {
    address: hex("address").notNull(),
    keyId: hex("key_id").notNull(),
    block: big("block").notNull(),
    tx: hex("tx").notNull(),
  })
  .existing()

export const tokenTransfer = ponderViews
  .view("token_transfer", {
    id: text("id").notNull(),
    from: hex("from").notNull(),
    to: hex("to").notNull(),
    value: big("value").notNull(),
    block: big("block").notNull(),
    logIndex: integer("log_index").notNull(),
    tx: hex("tx").notNull(),
    timestamp: big("timestamp").notNull(),
  })
  .existing()

/** Every card hold event, in chain order: who moved a hold, with which transaction. */
export const cardHoldEvent = ponderViews
  .view("card_hold_event", {
    id: text("id").notNull(),
    holdId: hex("hold_id"),
    account: hex("account"),
    kind: text("kind").notNull(),
    amount: big("amount").notNull(),
    caller: hex("caller"),
    block: big("block").notNull(),
    logIndex: integer("log_index").notNull(),
    tx: hex("tx").notNull(),
    timestamp: big("timestamp").notNull(),
  })
  .existing()

/** Every allowance event: approved, spent, credited back, revoked, closed. */
export const allowanceEvent = ponderViews
  .view("allowance_event", {
    id: text("id").notNull(),
    allowanceId: hex("allowance_id").notNull(),
    kind: text("kind").notNull(),
    ref: hex("ref"),
    amount: big("amount").notNull(),
    periodIndex: big("period_index"),
    block: big("block").notNull(),
    logIndex: integer("log_index").notNull(),
    tx: hex("tx").notNull(),
    timestamp: big("timestamp").notNull(),
  })
  .existing()

/** Ponder's own checkpoint view: how far the indexer has read. */
export const ponderCheckpoint = ponderViews
  .view("_ponder_checkpoint", {
    chainName: text("chain_name").notNull(),
    chainId: bigint("chain_id", { mode: "number" }).notNull(),
    latestCheckpoint: text("latest_checkpoint").notNull(),
  })
  .existing()

/** Every Invoices event (S06b D-S06b-7): paid, cancelled, published, epoch. */
export const invoiceChainEvent = ponderViews
  .view("invoice_chain_event", {
    id: text("id").notNull(),
    invoiceId: hex("invoice_id"),
    issuer: hex("issuer").notNull(),
    kind: text("kind").notNull(),
    payer: hex("payer"),
    amount: big("amount"),
    replacedBy: hex("replaced_by"),
    epoch: big("epoch"),
    block: big("block").notNull(),
    logIndex: integer("log_index").notNull(),
    tx: hex("tx").notNull(),
    timestamp: big("timestamp").notNull(),
  })
  .existing()
