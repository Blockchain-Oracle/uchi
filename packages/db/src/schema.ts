/**
 * Uchi's own tables, in the Postgres schema `app` (Ponder and pg-boss keep their own schemas). Column names are
 * snake_case from the keys. Money: tUSD8 base units (`usd`) and kobo (`kobo`) as bigint; never a float.
 * Secrets (tokens, PINs, the provider's answers that carry them) are stored only encrypted (`*_enc`).
 */
import { sql } from "drizzle-orm"
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

export const app = pgSchema("app")

const at = (name?: string) =>
  name ? timestamp(name, { withTimezone: true }) : timestamp({ withTimezone: true })
const created = () => at().notNull().defaultNow()
const money = () => bigint({ mode: "bigint" })

// ------------------------------------------------------------------ enums

export const paymentStatus = app.enum("payment_status", [
  "signing",
  "not_funded",
  "held",
  "sent",
  "taking_longer",
  "unresolved",
  "delivered",
  "refunding",
  "refunded",
  "reclaimed",
  "delivered_after_refund",
])
export const chainStatus = app.enum("chain_status", [
  "none",
  "held",
  "released",
  "refunded",
  "reclaimed",
])
export const userOpStatus = app.enum("user_op_status", [
  "prepared",
  "sending",
  "included",
  "failed",
  "abandoned",
])
export const attemptState = app.enum("attempt_state", ["prepared", "dispatching", "answered"])
export const chainSendStatus = app.enum("chain_send_status", [
  "signed",
  "sent",
  "mined",
  "failed",
  "replaced",
])
export const grantStatus = app.enum("grant_status", ["reserved", "sending", "confirmed", "failed"])

// ------------------------------------------------------------------ people and keys

export const account = app.table("account", {
  id: uuid().primaryKey().defaultRandom(),
  /** The account's address on Aevum, lowercase. */
  address: text().notNull().unique(),
  /** Salt for recipient hashes: private, random, never on chain (the factory's salt is public). */
  recipientSalt: text().notNull(),
  /** Where VTpass texts tokens and PINs, as the person typed it last. */
  contactPhone: text(),
  createdAt: created(),
})

/** One row per passkey: its account, public key and the factory salt that gave the address. */
export const passkey = app.table(
  "passkey",
  {
    credentialId: text().primaryKey(),
    accountId: uuid()
      .notNull()
      .references(() => account.id),
    /** The COSE public key, base64url, for @simplewebauthn. */
    publicKey: text().notNull(),
    qx: text().notNull(),
    qy: text().notNull(),
    factorySalt: text().notNull(),
    counter: bigint({ mode: "number" }).notNull().default(0),
    transports: jsonb().$type<string[]>(),
    createdAt: created(),
    lastUsedAt: at(),
  },
  (t) => [uniqueIndex("passkey_key").on(t.qx, t.qy)],
)

export const session = app.table(
  "session",
  {
    /** sha256 of the cookie's random value. */
    id: text().primaryKey(),
    accountId: uuid()
      .notNull()
      .references(() => account.id),
    createdAt: created(),
    lastSeenAt: at().notNull().defaultNow(),
    expiresAt: at().notNull(),
  },
  (t) => [index("session_account").on(t.accountId)],
)

/** WebAuthn challenges, one use each. */
export const challenge = app.table("challenge", {
  id: uuid().primaryKey().defaultRandom(),
  kind: text().$type<"register" | "sign_in">().notNull(),
  challenge: text().notNull(),
  createdAt: created(),
  expiresAt: at().notNull(),
  usedAt: at(),
})

// ------------------------------------------------------------------ prices and the catalogue

export const rate = app.table(
  "rate",
  {
    id: uuid().primaryKey().defaultRandom(),
    currency: text().notNull(),
    source: text().notNull(),
    scaled: text().notNull(),
    decimals: integer().notNull(),
    at: at().notNull(),
  },
  (t) => [index("rate_latest").on(t.currency, t.at)],
)

export const catalogueService = app.table("catalogue_service", {
  serviceId: text().primaryKey(),
  kind: text().notNull(),
  name: text().notNull(),
  minKobo: money(),
  maxKobo: money(),
  /** The biller is answering (from recent name checks and purchases). */
  up: boolean().notNull().default(true),
  /** The operator's switch. */
  on: boolean().notNull().default(true),
  updatedAt: at().notNull().defaultNow(),
})

export const catalogueVariation = app.table(
  "catalogue_variation",
  {
    serviceId: text().notNull(),
    code: text().notNull(),
    name: text().notNull(),
    kobo: money().notNull(),
    fixed: boolean().notNull(),
    updatedAt: at().notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.code] })],
)

/** Name checks, kept so the quote binds the name that was shown, and reused for 30 s per number. */
export const nameCheck = app.table(
  "name_check",
  {
    id: uuid().primaryKey().defaultRandom(),
    serviceId: text().notNull(),
    number: text().notNull(),
    variant: text().notNull().default(""),
    result: jsonb().notNull(),
    checkedAt: at().notNull().defaultNow(),
  },
  (t) => [index("name_check_recent").on(t.serviceId, t.number, t.variant, t.checkedAt)],
)

// ------------------------------------------------------------------ quotes and payments

/**
 * A price. A preview (no account, no order) shows on review; the signed quote is made at prepare time for the
 * payer's account and binds every term (acceptance/S02.md D-S02-7).
 */
export const quote = app.table("quote", {
  id: text().primaryKey(),
  accountId: uuid().references(() => account.id),
  /** The bill as asked: kind, biller, number, plan, quantity, phone (packages/api BillAsk). */
  ask: jsonb().notNull(),
  nameCheckId: uuid().references(() => nameCheck.id),
  verifiedName: text(),
  /** The plan bought, by its catalogue name, for the receipt (data, TV change, Showmax, exams). */
  planName: text(),
  kobo: money().notNull(),
  usd: money().notNull(),
  rateScaled: text().notNull(),
  rateDecimals: integer().notNull(),
  rateSource: text().notNull(),
  rateAt: at().notNull(),
  deliverWindowS: integer().notNull(),
  /** A test number that never delivers: the short window. */
  testWindow: boolean().notNull().default(false),
  createdAt: created(),
  expiresAt: at().notNull(),
  /** Set when signed: the order as BillEscrow reads it, its id, and the quoter's signature. */
  order: jsonb(),
  orderId: text().unique(),
  quoteSig: text(),
  /** The preview this signed quote came from (the person saw its dollars). */
  previewId: text(),
})

export const payment = app.table(
  "payment",
  {
    id: text().primaryKey(),
    accountId: uuid()
      .notNull()
      .references(() => account.id),
    quoteId: text()
      .notNull()
      .unique()
      .references(() => quote.id),
    orderId: text().notNull().unique(),
    status: paymentStatus().notNull().default("signing"),
    chain: chainStatus().notNull().default("none"),
    version: integer().notNull().default(1),
    kind: text().notNull(),
    serviceId: text().notNull(),
    /** The full number is needed to buy; it never leaves the payer's own views. */
    number: text().notNull(),
    numberLast4: text().notNull(),
    verifiedName: text(),
    kobo: money().notNull(),
    usd: money().notNull(),
    /** The public receipt's address. */
    receiptSlug: text().notNull().unique(),
    deliverBy: at(),
    fundTx: text(),
    releaseTx: text(),
    refundTx: text(),
    reclaimTx: text(),
    refundReason: text(),
    /** Why a "delivered" answer didn't match (D-S02-22). */
    unresolved: jsonb().$type<string[]>(),
    proofHash: text(),
    proofSalt: text(),
    providerReference: text(),
    /** The token, PINs, voucher, codes and units, encrypted (packages/services crypto). */
    secretsEnc: text(),
    createdAt: created(),
    updatedAt: at().notNull().defaultNow(),
    heldAt: at(),
    sentAt: at(),
    deliveredAt: at(),
    endedAt: at(),
  },
  (t) => [
    index("payment_account").on(t.accountId, t.createdAt),
    index("payment_open")
      .on(t.status)
      .where(
        sql`${t.status} not in ('not_funded', 'refunded', 'reclaimed', 'delivered_after_refund')`,
      ),
  ],
)

/** The sponsored operation that funds a payment: stored unsigned at prepare, signed at submit. */
export const userOp = app.table(
  "user_op",
  {
    hash: text().primaryKey(),
    accountId: uuid()
      .notNull()
      .references(() => account.id),
    paymentId: text()
      .notNull()
      .references(() => payment.id),
    status: userOpStatus().notNull().default("prepared"),
    /** `fund` pays the order; `reclaim` is the payer's own Take it back after the deadline. */
    purpose: text().$type<"fund" | "reclaim">().notNull().default("fund"),
    op: jsonb().notNull(),
    signature: text(),
    /** The chain's head when it was sent: the indexer's event must come after this. */
    submittedBlock: bigint({ mode: "bigint" }),
    txHash: text(),
    success: boolean(),
    error: text(),
    createdAt: created(),
    sentAt: at(),
    endedAt: at(),
  },
  (t) => [
    uniqueIndex("user_op_one_live")
      .on(t.accountId)
      .where(sql`${t.status} in ('prepared', 'sending')`),
    index("user_op_payment").on(t.paymentId),
  ],
)

/** One request to the biller (D-S02-10). Only one live attempt per payment. */
export const attempt = app.table(
  "attempt",
  {
    id: uuid().primaryKey().defaultRandom(),
    paymentId: text()
      .notNull()
      .references(() => payment.id),
    requestId: text().notNull().unique(),
    state: attemptState().notNull().default("prepared"),
    body: jsonb().notNull(),
    live: boolean().notNull().default(true),
    /** The outcome kind of the last answer (pay or requery). */
    lastOutcome: text(),
    /** Our own `pay` was answered `019`. */
    refusedAsDuplicate: boolean().notNull().default(false),
    /** The raw answers, encrypted: they can carry the token. */
    answersEnc: text(),
    requeries: integer().notNull().default(0),
    createdAt: created(),
    dispatchedAt: at(),
    answeredAt: at(),
    nextCheckAt: at(),
  },
  (t) => [uniqueIndex("attempt_one_live").on(t.paymentId).where(sql`${t.live}`)],
)

/** When each product and number was last sent to VTpass, by anyone (the 45 s spacing). */
export const vendSlot = app.table(
  "vend_slot",
  {
    serviceId: text().notNull(),
    number: text().notNull(),
    lastSentAt: at().notNull(),
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.number] })],
)

/** Irreversible jobs claim a row here in the same transaction that moves the payment. */
export const outbox = app.table(
  "outbox",
  {
    id: uuid().primaryKey().defaultRandom(),
    kind: text().$type<"vend" | "release" | "refund" | "reclaim" | "starter">().notNull(),
    subject: text().notNull(),
    claimedAt: at(),
    doneAt: at(),
    createdAt: created(),
  },
  (t) => [uniqueIndex("outbox_once").on(t.kind, t.subject)],
)

// ------------------------------------------------------------------ our own transactions

/** A key's lane: its next nonce and whether it is stopped. Owned through an advisory lock. */
export const lane = app.table("lane", {
  name: text().primaryKey(),
  nextNonce: bigint({ mode: "bigint" }),
  stopped: boolean().notNull().default(false),
  updatedAt: at().notNull().defaultNow(),
})

export const chainSend = app.table(
  "chain_send",
  {
    id: uuid().primaryKey().defaultRandom(),
    lane: text().notNull(),
    nonce: bigint({ mode: "bigint" }).notNull(),
    purpose: text().notNull(),
    subject: text(),
    to: text().notNull(),
    data: text().notNull(),
    gasPrice: bigint({ mode: "bigint" }).notNull(),
    gas: bigint({ mode: "bigint" }).notNull(),
    raw: text().notNull(),
    hash: text().notNull().unique(),
    status: chainSendStatus().notNull().default("signed"),
    bumps: integer().notNull().default(0),
    minedBlock: bigint({ mode: "bigint" }),
    createdAt: created(),
    sentAt: at(),
    endedAt: at(),
  },
  (t) => [index("chain_send_lane").on(t.lane, t.nonce), index("chain_send_subject").on(t.subject)],
)

export const starterGrant = app.table("starter_grant", {
  id: uuid().primaryKey().defaultRandom(),
  accountId: uuid()
    .notNull()
    .unique()
    .references(() => account.id),
  credentialId: text().notNull().unique(),
  usd: money().notNull(),
  status: grantStatus().notNull().default("reserved"),
  chainSendId: uuid(),
  createdAt: created(),
  confirmedAt: at(),
})

// ------------------------------------------------------------------ the rest

export const savedBill = app.table(
  "saved_bill",
  {
    id: uuid().primaryKey().defaultRandom(),
    accountId: uuid()
      .notNull()
      .references(() => account.id),
    label: text().notNull(),
    kind: text().notNull(),
    serviceId: text().notNull(),
    number: text().notNull(),
    variant: text(),
    verifiedName: text(),
    createdAt: created(),
  },
  (t) => [uniqueIndex("saved_bill_once").on(t.accountId, t.serviceId, t.number)],
)

/** "Try a test meter": one row per DisCo's test meter, held for one visitor at a time. */
export const testFixture = app.table("test_fixture", {
  serviceId: text().primaryKey(),
  number: text().notNull(),
  meterType: text().notNull(),
  reservedUntil: at(),
  lastPaidAt: at(),
})

export const alarm = app.table(
  "alarm",
  {
    id: uuid().primaryKey().defaultRandom(),
    kind: text().notNull(),
    message: text().notNull(),
    data: jsonb(),
    createdAt: created(),
    emailedAt: at(),
    resolvedAt: at(),
  },
  (t) => [index("alarm_open").on(t.kind).where(sql`${t.resolvedAt} is null`)],
)

/** How far the worker has read the indexer's events. */
export const cursor = app.table("cursor", {
  name: text().primaryKey(),
  position: text().notNull(),
  updatedAt: at().notNull().defaultNow(),
})
