/**
 * Uchi's own tables, in the Postgres schema `app` (Ponder and pg-boss keep their own schemas). Column names are
 * snake_case from the keys. Money: tUSD8 base units (`usd`) and kobo (`kobo`) as bigint; never a float.
 * Secrets (tokens, PINs, the provider's answers that carry them) are stored only encrypted (`*_enc`).
 */
import { sql } from "drizzle-orm"
import {
  type AnyPgColumn,
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  serial,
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
  /**
   * `passkey`: a person's account. `wallet`: a wallet that paid a link (its own address, its own recipient salt, no
   * passkey, so nobody signs in as it; acceptance/S04.md, Codex #1).
   */
  kind: text().$type<"passkey" | "wallet">().notNull().default("passkey"),
  /** Shown on pay links and to family ("Ada"); null until the person sets it (S06 Settings → Account). */
  displayName: text(),
  /** Which events may reach this account by push and email (S06 D-S06-15); security notices are always on. */
  notifyPrefs: jsonb().$type<Partial<Record<NoticeTopic, boolean>>>().notNull().default({}),
  /** When Uchi last offered push after a delivery or a purchase (asked once, never on arrival). */
  pushAskedAt: timestamp({ withTimezone: true }),
  /** The language its emails and pushes go in: the last one chosen on a signed-in device (S07 D-S07-11). */
  lang: text().$type<"en" | "fr" | "sw">().notNull().default("en"),
  /**
   * Deleted and kept only as a sign-in record (acceptance/S06.md D-S06-12): nothing before this time is shown again
   * (Money in from the indexer included). Null for an account never deleted.
   */
  historyFrom: at(),
  /** Set while a deletion's operation is on its way: no new payment, card, allowance or auto top-up starts. */
  deletingAt: at(),
  createdAt: created(),
})

/**
 * A browser, known by an httpOnly cookie whose secret is kept hashed (acceptance/S04.md D-S04-1). It owns the pay
 * links made signed out, holds a shared card, and is entitled to a payment its wallet funded. Signing in on it moves
 * its links to the account.
 */
export const device = app.table("device", {
  id: uuid().primaryKey().defaultRandom(),
  /** sha256 of the cookie's random value. */
  secretHash: text().notNull().unique(),
  /** The account signed in on it last, once its links were claimed. */
  accountId: uuid().references(() => account.id),
  createdAt: created(),
  lastSeenAt: at().notNull().defaultNow(),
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
    /** What the person sees in Devices ("iPhone", "Mac", "Android", "Windows"), from the browser that made it. */
    deviceName: text(),
    /**
     * `active` signs in and signs operations. `pending`: a device being added (acceptance/S06.md D-S06-11), unusable
     * until its `addPasskey` is mined from a device already on the account.
     */
    state: text().$type<"active" | "pending">().notNull().default("active"),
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
    /** The passkey that signed in (S06: removing a device ends its sessions). */
    credentialId: text(),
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
  /** Why the operator turned it off, shown beside it everywhere and on `/status` (S07). */
  offReason: text(),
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
    /** How long the biller took to answer (S07: `/status`). */
    ms: integer(),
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
  /** An AI app's quote (acceptance/S05.md D-S05-6): the OAuth grant it was made for, and when it was paid. */
  grantId: uuid(),
  usedAt: at(),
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
    /** A pay link's payment: the link and its attempt (the chain's link id is keccak256(id, attempt)). */
    linkId: text(),
    linkAttempt: integer(),
    /** A wallet's payment: the browser that asked for it (sees the token) and its EIP-3009 signature. */
    payerDeviceId: uuid(),
    authSig: text(),
    /** An AI app's payment: the allowance it was paid under and the reason it gave (shown on the receipt). */
    agentAllowanceId: text(),
    reason: text(),
    /** An auto top-up's run (S06): the payment reads "Auto top-up". */
    autoTopupId: text(),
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

/**
 * A pay link (acceptance/S04.md D-S04-2): a bill without a price, asked by someone, paid by anyone with the link.
 * Owned by an account or, made signed out, by a device. One payer at a time holds the lease, which lives exactly as
 * long as the quote issued for it (Codex #3, #4).
 */
export const payLink = app.table(
  "pay_link",
  {
    /** 16 random bytes, base64url: the address `/p/<id>`. */
    id: text().primaryKey(),
    /** Bumped by Ask again: the chain's link id is keccak256(id, attempt). */
    attempt: integer().notNull().default(0),
    ownerAccountId: uuid().references(() => account.id),
    ownerDeviceId: uuid().references(() => device.id),
    askedBy: text().notNull(),
    note: text(),
    /** The bill as asked (packages/api BillAsk). */
    ask: jsonb().notNull(),
    /** The name checked when the link was made: the baseline every later check is compared with. */
    verifiedName: text(),
    kobo: money().notNull(),
    savedBillId: uuid().references(() => savedBill.id),
    /** Made by a tap on this sticker, to pay it from a wallet (acceptance/S04.md D-S04-9). */
    stickerId: text(),
    status: text().$type<"open" | "cancelled" | "replaced">().notNull().default("open"),
    replacedBy: text(),
    /** The payer holding the lease ("account:<id>" or "wallet:<address>") and until when. */
    leaseHolder: text(),
    leaseUntil: at(),
    /** This attempt's payment, once someone prepared one. */
    paymentId: text(),
    createdAt: created(),
    expiresAt: at().notNull(),
    endedAt: at(),
  },
  (t) => [
    index("pay_link_owner_account").on(t.ownerAccountId, t.createdAt),
    index("pay_link_owner_device").on(t.ownerDeviceId, t.createdAt),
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
    /** A bill's operation names its payment; a card's names its card. */
    paymentId: text().references(() => payment.id),
    cardId: text().references((): AnyPgColumn => card.id),
    /** An AI app's allowance: `agent-grant`, `agent-change` (revoke and a new one), `agent-stop` (revoke). */
    agentAllowanceId: text(),
    /**
     * What an S06 operation is about: an auto top-up (`auto-grant`, `auto-change`, `auto-stop`), a device join
     * (`device-add`), a passkey's credential id (`device-remove`), or the account itself (`account-delete`).
     */
    subject: text(),
    status: userOpStatus().notNull().default("prepared"),
    /**
     * `fund` pays the order; `reclaim` is the payer's own Take it back after the deadline. A card: `card-make` (the
     * token approval and the allowance), `card-stop` (revoke), `card-limit` (revoke and a new allowance),
     * `card-owed` (pay what is owed). `send` moves dollars out of the account to any address (Send).
     */
    purpose: text()
      .$type<
        | "fund"
        | "reclaim"
        | "card-make"
        | "card-stop"
        | "card-limit"
        | "card-owed"
        | "send"
        | "agent-grant"
        | "agent-change"
        | "agent-stop"
        | "auto-grant"
        | "auto-change"
        | "auto-stop"
        | "device-add"
        | "device-remove"
        | "account-delete"
        | "invoice-pay"
        | "invoice-cancel"
      >()
      .notNull()
      .default("fund"),
    /** A send's destination and amount (tUSD8 base units); null for every other purpose. */
    sendTo: text(),
    amount: bigint({ mode: "bigint" }),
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
    /** How long the biller took to answer the first `pay` (S07: `/status`; `answeredAt` moves with each requery). */
    payAnswerMs: integer(),
    /** Africa's Talking's own id for this send (`ATQid_…`): what `find` and the status callback name. */
    providerRef: text(),
    /** The provider's status callback for this send, as it came (Africa's Talking: `Success` or `Failed`). */
    callback: jsonb(),
    createdAt: created(),
    dispatchedAt: at(),
    answeredAt: at(),
    nextCheckAt: at(),
  },
  (t) => [
    uniqueIndex("attempt_one_live").on(t.paymentId).where(sql`${t.live}`),
    index("attempt_provider_ref").on(t.providerRef),
  ],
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

/**
 * A tap sticker (acceptance/S04.md D-S04-9): one NFC tag or printed QR holding `/t/<id>`, pointing to a saved bill.
 * Each sticker has its own code, so a lost one is revoked alone. A report flags it for review and never pauses it.
 */
export const sticker = app.table(
  "sticker",
  {
    /** 9 random bytes, base64url: the address `/t/<id>`. */
    id: text().primaryKey(),
    accountId: uuid()
      .notNull()
      .references(() => account.id),
    /** Null once the bill is deleted: the sticker no longer points anywhere. */
    savedBillId: uuid().references(() => savedBill.id),
    label: text().notNull(),
    /** Who the tapper is told made it ("Mama Tunde's home"). */
    madeBy: text().notNull(),
    presetKobo: money(),
    /** Where the biller texts the token: the home's phone (electricity, TV and exam need one). */
    phone: text(),
    writtenAt: at(),
    lockedAt: at(),
    revokedAt: at(),
    reportedAt: at(),
    reports: integer().notNull().default(0),
    createdAt: created(),
  },
  (t) => [index("sticker_bill").on(t.savedBillId, t.createdAt)],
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

// ------------------------------------------------------------------ the card (S03)

export const cardState = app.enum("card_state", [
  "signing", // the person is approving the allowance
  "making", // the allowance is mined; the issuer is making the card
  "ready",
  "frozen", // paused at the issuer; nothing changed on chain
  "stopping", // revoke sent; closing at the issuer
  "stopped",
  "ended", // past its end date
  "failed", // the issuer couldn't make it; the allowance was revoked
])

export const purchaseStatus = app.enum("purchase_status", [
  "deciding", // the hold is being sent
  "held",
  "paid", // charged in full (or what was charged, with the rest back)
  "paid_some_held", // charged less; the rest still held until the issuer drops it
  "refunded", // cancelled, dropped or refunded: the money is back
  "reclaimed", // anyone's Take it back after the hold's date
  "owed", // charged more than held; Uchi paid the rest
  "declined",
  "late_back", // our hold was mined after we declined; sent back
])

/** One card: an allowance on chain with its own card key, and the card at the issuer. No number is ever stored. */
export const card = app.table(
  "card",
  {
    id: text().primaryKey(),
    accountId: uuid()
      .notNull()
      .references(() => account.id),
    state: cardState().notNull().default("signing"),
    name: text().notNull(),
    /** The allowance id on chain (bytes32 hex), once approved. */
    allowanceId: text().unique(),
    /** The card key: child `keyIndex` of the gateway's card-key master; the web knows only the public side. */
    keyIndex: serial().notNull().unique(),
    cardKey: text().notNull(),
    capPerPeriod: money().notNull(),
    maxPerSpend: money().notNull(),
    /** Seconds: a day, a week or 30 days. */
    period: integer().notNull(),
    startsAt: at().notNull(),
    endsAt: at().notNull(),
    shopKinds: integer().notNull(),
    onePurchase: boolean().notNull().default(false),
    /** An AI app's own card (A21): it spends under that app's allowance, changed and stopped from there. */
    agentGrantId: uuid(),
    issuer: text().notNull().default("lithic"),
    issuerToken: text().unique(),
    last4: text(),
    expMonth: text(),
    expYear: text(),
    /** A mined refusal costs gas: a few a day per card, then declines come from the simulation alone. */
    refusalsToday: integer().notNull().default(0),
    /** Frozen by the operator (S07), with the reason its owner sees; only the operator unfreezes it. */
    opsFrozenReason: text(),
    refusalsDay: text(),
    approveTx: text(),
    revokeTx: text(),
    createdAt: created(),
    updatedAt: at().notNull().defaultNow(),
    stoppedAt: at(),
  },
  (t) => [index("card_account").on(t.accountId, t.createdAt)],
)

/**
 * Every limit a card has had, one allowance on chain each. Changing the limit revokes the live one and approves the
 * next in one Face ID; the card's page keeps the old ones as history.
 */
export const cardLimit = app.table(
  "card_limit",
  {
    allowanceId: text().primaryKey(),
    cardId: text()
      .notNull()
      .references(() => card.id),
    /** `pending` until its operation is mined; then `live`, and `replaced` once a newer one is. */
    state: text().$type<"pending" | "live" | "replaced" | "dropped">().notNull().default("pending"),
    capPerPeriod: money().notNull(),
    maxPerSpend: money().notNull(),
    period: integer().notNull(),
    shopKinds: integer().notNull(),
    startsAt: at().notNull(),
    /** The operation that approves it (and revokes the one before). */
    opHash: text(),
    approveTx: text(),
    createdAt: created(),
    endedAt: at(),
  },
  (t) => [index("card_limit_card").on(t.cardId, t.createdAt)],
)

/** One purchase the issuer asked about: its hold on chain and everything that followed. */
export const purchase = app.table(
  "purchase",
  {
    id: text().primaryKey(),
    cardId: text()
      .notNull()
      .references(() => card.id),
    accountId: uuid()
      .notNull()
      .references(() => account.id),
    /** The issuer's id for this purchase: one hold, one answer. */
    issuerToken: text().notNull().unique(),
    holdId: text().notNull().unique(),
    status: purchaseStatus().notNull().default("deciding"),
    shop: text().notNull(),
    mcc: text(),
    shopKind: integer().notNull(),
    /** What the shop asked, and what was held (with the margin for shops that may charge more). */
    asked: money().notNull(),
    held: money().notNull(),
    captured: money().notNull().default(sql`0`),
    returned: money().notNull().default(sql`0`),
    refunded: money().notNull().default(sql`0`),
    owed: money().notNull().default(sql`0`),
    /** Our reason for a decline (`card-limit-reached`, …) and the numbers that caused it. */
    declineReason: text(),
    declineValues: jsonb().$type<Record<string, string>>(),
    /** The issuer's result code we answered with. */
    answer: text(),
    /** Request in → answer out, in ms. */
    decidedMs: integer(),
    /** The card relayer that sent the hold, the signed bytes' hash, and the mined result. */
    relayer: text(),
    holdTx: text(),
    holdBlock: bigint({ mode: "bigint" }),
    refusalTx: text(),
    expiresAt: at(),
    createdAt: created(),
    updatedAt: at().notNull().defaultNow(),
    endedAt: at(),
  },
  (t) => [
    index("purchase_card").on(t.cardId, t.createdAt),
    index("purchase_account").on(t.accountId, t.createdAt),
  ],
)

/** One on-chain step that followed a purchase (capture, release, refund, owed), with its transaction. */
export const purchaseStep = app.table(
  "purchase_step",
  {
    id: uuid().primaryKey().defaultRandom(),
    purchaseId: text()
      .notNull()
      .references(() => purchase.id),
    kind: text()
      .$type<
        "capture" | "release" | "release_expired" | "refund" | "owed" | "owed_paid" | "late_back"
      >()
      .notNull(),
    amount: money().notNull(),
    /** The issuer's event this step follows: each moves money once (the contract's `ref`). */
    ref: text().notNull().unique(),
    tx: text(),
    createdAt: created(),
    doneAt: at(),
  },
  (t) => [index("purchase_step_purchase").on(t.purchaseId)],
)

/** The issuer's notices, saved as they arrive (checked first), then claimed and followed by the worker. */
export const cardNotice = app.table(
  "card_notice",
  {
    /** The notice's own id (`webhook-id`): a repeat is the same row. */
    id: text().primaryKey(),
    type: text().notNull(),
    issuerToken: text(),
    body: jsonb().notNull(),
    receivedAt: created(),
    claimedAt: at(),
    doneAt: at(),
    error: text(),
  },
  (t) => [index("card_notice_open").on(t.receivedAt).where(sql`${t.doneAt} is null`)],
)

/**
 * An email address someone gave us (acceptance/S04.md D-S04-11): optional, and used only once confirmed through the
 * link we send it. It belongs to one thing: an account (its payments, its links, its stickers and its cards), a pay
 * link a signed-out person asked with, or a payment a wallet made. Removing it stops every email to it.
 */
export const emailAddress = app.table(
  "email_address",
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Lowercase, as typed. */
    address: text().notNull(),
    accountId: uuid().references(() => account.id),
    linkId: text(),
    paymentId: text(),
    /**
     * An invoice's client (typed by the sender) or its payer's receipt address (typed by the payer): used without
     * confirmation for that invoice's own emails only, under their limits (acceptance/S06b.md D-S06b-8).
     */
    invoiceId: text(),
    /** sha256 of the confirmation link's secret; the secret itself is only in the email. */
    confirmHash: text().notNull().unique(),
    confirmedAt: at(),
    removedAt: at(),
    createdAt: created(),
  },
  (t) => [
    index("email_address_account").on(t.accountId),
    index("email_address_link").on(t.linkId),
    index("email_address_payment").on(t.paymentId),
  ],
)

/**
 * Emails to send: written in the same transaction as what they tell (a payment delivered or refunded, a card
 * changed), then sent by the worker. `dedupe` makes each one once; the content is rendered when it is sent, so a
 * token is never stored outside its encrypted payment.
 */
export const email = app.table(
  "email",
  {
    id: uuid().primaryKey().defaultRandom(),
    addressId: uuid()
      .notNull()
      .references(() => emailAddress.id),
    kind: text()
      .$type<
        | "confirm"
        | "delivered"
        | "refunded"
        | "card-owed"
        | "card-notice"
        | "card-ending"
        | "notice"
        | "invoice-sent"
        | "invoice-reminder"
        | "invoice-receipt"
      >()
      .notNull(),
    /** What it is about: a payment, a card or a purchase id. */
    ref: text().notNull(),
    data: jsonb().$type<Record<string, string>>(),
    dedupe: text().notNull().unique(),
    status: text().$type<"pending" | "sent" | "skipped" | "failed">().notNull().default("pending"),
    attempts: integer().notNull().default(0),
    nextAt: at().notNull().defaultNow(),
    providerId: text(),
    error: text(),
    createdAt: created(),
    sentAt: at(),
  },
  (t) => [index("email_due").on(t.nextAt).where(sql`${t.status} = 'pending'`)],
)

/**
 * A card shared with someone at home (acceptance/S04.md D-S04-12): a private link `/c/<code>` (32 random bytes; only
 * its hash is kept). The first browser to tap "Keep this card on this phone" holds it (its device cookie); a new link
 * or Stop sharing ends this one. Purchases made while it is held read "Mum · shop" to the sharer.
 */
export const cardShare = app.table(
  "card_share",
  {
    id: text().primaryKey(),
    cardId: text()
      .notNull()
      .references(() => card.id),
    /** Who it's for, as the sharer wrote it ("Mum"), and the sharer's own name as they know them ("Ada"). */
    name: text().notNull(),
    sharerName: text().notNull(),
    codeHash: text().notNull().unique(),
    holderDeviceId: uuid().references(() => device.id),
    claimedAt: at(),
    endedAt: at(),
    createdAt: created(),
  },
  (t) => [index("card_share_card").on(t.cardId, t.createdAt)],
)

// ------------------------------------------------------------------ AI apps (acceptance/S05.md)

/**
 * An app that may ask someone to connect: a client metadata document's URL (fetched only from trusted hosts) or a
 * registered id (`dcr_…`, shown as unverified).
 */
export const oauthClient = app.table("oauth_client", {
  clientId: text().primaryKey(),
  kind: text().$type<"cimd" | "dcr">().notNull(),
  name: text(),
  redirectUris: jsonb().$type<string[]>().notNull(),
  fetchedAt: at(),
  createdAt: created(),
})

/** One sign-in, from /oauth/authorize to the code. Only the code's hash is kept; it is used once. */
export const oauthRequest = app.table(
  "oauth_request",
  {
    id: uuid().primaryKey().defaultRandom(),
    clientId: text().notNull(),
    clientLabel: text().notNull(),
    verified: boolean().notNull(),
    redirectUri: text().notNull(),
    state: text(),
    codeChallenge: text().notNull(),
    resource: text().notNull(),
    /** Set when the person decides: their account, what they granted, and the grant row it became. */
    accountId: uuid().references(() => account.id),
    scopes: jsonb().$type<string[]>(),
    grantId: uuid(),
    codeHash: text().unique(),
    approvedAt: at(),
    usedAt: at(),
    expiresAt: at().notNull(),
    createdAt: created(),
  },
  (t) => [index("oauth_request_expiry").on(t.expiresAt)],
)

/**
 * A connected app: what one account let one app do. `keyIndex` names its agent key (child of the worker's agent
 * master; the web knows only the address). The allowance it pays under is `agentAllowance`.
 */
export const oauthGrant = app.table(
  "oauth_grant",
  {
    id: uuid().primaryKey().defaultRandom(),
    accountId: uuid()
      .notNull()
      .references(() => account.id),
    clientId: text().notNull(),
    clientLabel: text().notNull(),
    /** The app's own short name for sentences ("Claude"), and whether its identity was checked. */
    appName: text().notNull(),
    verified: boolean().notNull(),
    scopes: jsonb().$type<string[]>().notNull(),
    resource: text().notNull(),
    keyIndex: serial().notNull().unique(),
    agentKey: text().notNull(),
    createdAt: created(),
    lastUsedAt: at(),
    revokedAt: at(),
  },
  (t) => [index("oauth_grant_account").on(t.accountId, t.createdAt)],
)

/** Access (1 h) and refresh (30 days, rotated) tokens, by hash. */
export const oauthToken = app.table(
  "oauth_token",
  {
    tokenHash: text().primaryKey(),
    grantId: uuid()
      .notNull()
      .references(() => oauthGrant.id),
    kind: text().$type<"access" | "refresh">().notNull(),
    expiresAt: at().notNull(),
    revokedAt: at(),
    rotatedAt: at(),
    createdAt: created(),
  },
  (t) => [index("oauth_token_grant").on(t.grantId)],
)

/** One allowed bill, as it was chosen: what the sentence and the proofs are built from. */
export type AllowedBill = {
  savedBillId: string
  label: string
  serviceId: string
  kind: string
  numberLast4: string
  verifiedName: string | null
  recipientHash: string
}

/**
 * An allowance an AI app pays under (one on chain each). Change revokes the live one and approves the next in one
 * Face ID; the old row stays as history (`replaced`).
 */
export const agentAllowance = app.table(
  "agent_allowance",
  {
    id: text().primaryKey(),
    grantId: uuid()
      .notNull()
      .references(() => oauthGrant.id),
    accountId: uuid()
      .notNull()
      .references(() => account.id),
    state: text()
      .$type<"signing" | "active" | "stopping" | "stopped" | "replaced" | "failed">()
      .notNull()
      .default("signing"),
    allowanceId: text().notNull().unique(),
    capPerPeriod: money().notNull(),
    maxPerSpend: money().notNull(),
    lifetimeCap: money().notNull(),
    period: integer().notNull(),
    startsAt: at().notNull(),
    endsAt: at().notNull(),
    bills: jsonb().$type<AllowedBill[]>().notNull(),
    billsRoot: text().notNull(),
    shopKinds: integer().notNull(),
    cardId: text().references(() => card.id),
    /** The allowance this one replaced (Change). */
    previousId: text(),
    approveTx: text(),
    revokeTx: text(),
    stoppedBy: text().$type<"chat" | "web" | "disconnect" | "change">(),
    /** A mined refusal costs gas: a few a day, then refusals are answered from the simulation (D-S05-7). */
    refusalsToday: integer().notNull().default(0),
    refusalsDay: text(),
    createdAt: created(),
    stoppedAt: at(),
  },
  (t) => [index("agent_allowance_grant").on(t.grantId, t.createdAt)],
)

/** A spend the chain refused (or would have, past the day's budget): the error, its numbers, and the proof. */
export const agentRefusal = app.table(
  "agent_refusal",
  {
    id: uuid().primaryKey().defaultRandom(),
    agentAllowanceId: text()
      .notNull()
      .references(() => agentAllowance.id),
    accountId: uuid()
      .notNull()
      .references(() => account.id),
    kind: text().$type<"bill" | "card">().notNull(),
    /** What was asked: the bill (biller, last digits, naira, dollars) or the purchase (shop, kind, dollars). */
    asked: jsonb().$type<Record<string, string>>().notNull(),
    errorName: text().notNull(),
    args: jsonb().$type<string[]>().notNull(),
    /** The mined, failed transaction; null when the day's budget was spent. */
    txHash: text(),
    createdAt: created(),
  },
  (t) => [
    index("agent_refusal_allowance").on(t.agentAllowanceId, t.createdAt),
    index("agent_refusal_account").on(t.accountId, t.createdAt),
  ],
)

/**
 * An AI app's bill payment waiting for the worker: the web stores it, the worker signs with the agent key and
 * relays `payBillWithSig`. One per quote.
 */
export const agentPay = app.table("agent_pay", {
  quoteId: text()
    .primaryKey()
    .references(() => quote.id),
  agentAllowanceId: text()
    .notNull()
    .references(() => agentAllowance.id),
  paymentId: text().references(() => payment.id),
  state: text()
    .$type<"queued" | "sending" | "paid" | "refused" | "failed">()
    .notNull()
    .default("queued"),
  refusalId: uuid(),
  txHash: text(),
  error: text(),
  createdAt: created(),
  endedAt: at(),
})

// ------------------------------------------------------------------ S06: auto top-up, notices, push, devices

/** What a notice is about, for the switches in Settings → Email & notifications; `security` is always on. */
export type NoticeTopic =
  | "delivered"
  | "refunded"
  | "family"
  | "auto"
  | "ai"
  | "card"
  | "invoices"
  | "tv"
  | "security"

/** When an auto top-up runs (acceptance/S06.md D-S06-2). Days are Lagos days; runs start at 09:00 Lagos. */
export type AutoSchedule =
  /** 0 = Sunday … 6 = Saturday */
  | { every: "week"; weekday: number }
  /** the first run's Lagos date (YYYY-MM-DD); then every 14 days */
  | { every: "2weeks"; anchor: string }
  /** 1–28 */
  | { every: "month"; day: number }
  /** a TV bill, two days before the due date the biller gives */
  | { every: "tv-due"; daysBefore: number }

/** A Change waiting for Face ID: the new terms, applied to the auto top-up once its operation is mined. */
export type AutoPending = {
  userOpHash: string
  allowanceId: string
  capPerPeriod: string
  maxPerSpend: string
  lifetimeCap: string
  period: number
  startsAt: string
  endsAt: string
  ask: Record<string, unknown>
  planName: string | null
  kobo: string
  schedule: AutoSchedule
  headsUp: boolean
  nextRunAt: string | null
}

/**
 * An auto top-up (acceptance/S06.md D-S06-1): one saved bill paid on a schedule, inside an allowance on chain whose
 * spender is this auto top-up's own keeper key (child `keyIndex` of the agent master; only the worker signs). Skip,
 * Pause and Resume are the scheduler's records; Change and Stop are Face ID operations.
 */
export const autoTopup = app.table(
  "auto_topup",
  {
    id: text().primaryKey(),
    accountId: uuid()
      .notNull()
      .references(() => account.id),
    savedBillId: uuid()
      .notNull()
      .references(() => savedBill.id),
    state: text()
      .$type<"signing" | "active" | "stopping" | "stopped" | "ended" | "failed">()
      .notNull()
      .default("signing"),
    /** The bill as asked at every run (a `BillAsk`: kind, service, number, variant, plan or naira). */
    ask: jsonb().$type<Record<string, unknown>>().notNull(),
    planName: text(),
    kobo: money().notNull(),
    schedule: jsonb().$type<AutoSchedule>().notNull(),
    headsUp: boolean().notNull().default(true),
    /** The next run's time; null while it waits for a TV due date or once it ended. */
    nextRunAt: at(),
    /** The run the person skipped (Undo skip puts it back while it hasn't passed). */
    skippedRunAt: at(),
    /** The run whose heads-up went out. */
    headsUpFor: at(),
    pausedAt: at(),
    pausedBy: text().$type<"person" | "name-changed">(),
    /** A condition id from the graph while the last run couldn't happen (nothing moved), and its values. */
    needs: text(),
    needsValues: jsonb().$type<Record<string, string>>(),
    needsAt: at(),
    /** When the scheduler tries the current run again (balance low, biller down, refunded). */
    retryAt: at(),
    /** A refunded run tried once more (an hour later): the slot it was for. */
    retrySlotAt: at(),
    retries: integer().notNull().default(0),
    /** TV: the due date the biller gave at the last check (YYYY-MM-DD), when it gives one. */
    dueDate: text(),
    keyIndex: integer().notNull(),
    keeper: text().notNull(),
    allowanceId: text().notNull().unique(),
    capPerPeriod: money().notNull(),
    maxPerSpend: money().notNull(),
    lifetimeCap: money().notNull(),
    period: integer().notNull(),
    startsAt: at().notNull(),
    endsAt: at().notNull(),
    recipientHash: text().notNull(),
    pending: jsonb().$type<AutoPending>(),
    approveTx: text(),
    revokeTx: text(),
    stoppedBy: text().$type<"person" | "delete">(),
    stoppedAt: at(),
    endedAt: at(),
    /** The last "Run the next one now" (test network), to space them. */
    nowAt: at(),
    createdAt: created(),
  },
  (t) => [
    index("auto_topup_account").on(t.accountId, t.createdAt),
    index("auto_topup_bill").on(t.savedBillId),
  ],
)

/**
 * One run of an auto top-up: the slot it was for, and what happened. At most one run per auto top-up is being sent
 * at a time (a unique partial index), so a second tick can never pay twice (acceptance/S06.md C7).
 */
export const autoRun = app.table(
  "auto_run",
  {
    id: text().primaryKey(),
    autoTopupId: text()
      .notNull()
      .references(() => autoTopup.id),
    accountId: uuid()
      .notNull()
      .references(() => account.id),
    slotAt: at().notNull(),
    attempt: integer().notNull().default(1),
    trigger: text().$type<"schedule" | "retry" | "now">().notNull(),
    state: text()
      .$type<"queued" | "sending" | "paid" | "needs" | "failed">()
      .notNull()
      .default("queued"),
    condition: text(),
    values: jsonb().$type<Record<string, string>>(),
    quoteId: text(),
    paymentId: text(),
    txHash: text(),
    error: text(),
    createdAt: created(),
    endedAt: at(),
  },
  (t) => [
    uniqueIndex("auto_run_slot").on(t.autoTopupId, t.slotAt, t.attempt),
    uniqueIndex("auto_run_one_live")
      .on(t.autoTopupId)
      .where(sql`${t.state} in ('queued', 'sending')`),
    index("auto_run_topup").on(t.autoTopupId, t.createdAt),
  ],
)

/**
 * The bell (acceptance/S06.md D-S06-14): one row per event for an account. The words are rendered when read, from
 * `kind` and `values`; `pushedAt` marks it sent to the account's browsers. Never a token, a PIN or a card number.
 */
export const notice = app.table(
  "notice",
  {
    id: uuid().primaryKey().defaultRandom(),
    accountId: uuid()
      .notNull()
      .references(() => account.id),
    topic: text().$type<NoticeTopic>().notNull(),
    kind: text().notNull(),
    values: jsonb().$type<Record<string, string>>().notNull().default({}),
    /** The app path it opens ("/payments/p_…"). */
    href: text().notNull(),
    dedupe: text().notNull().unique(),
    readAt: at(),
    pushedAt: at(),
    createdAt: created(),
  },
  (t) => [
    index("notice_account").on(t.accountId, t.createdAt),
    index("notice_unpushed").on(t.createdAt).where(sql`${t.pushedAt} is null`),
  ],
)

/** A browser that turned push on (D-S06-15). Gone once the push service answers 404 or 410. */
export const pushSubscription = app.table(
  "push_subscription",
  {
    id: uuid().primaryKey().defaultRandom(),
    accountId: uuid()
      .notNull()
      .references(() => account.id),
    endpoint: text().notNull().unique(),
    p256dh: text().notNull(),
    auth: text().notNull(),
    userAgent: text(),
    createdAt: created(),
    lastOkAt: at(),
  },
  (t) => [index("push_subscription_account").on(t.accountId)],
)

/**
 * Add a device (D-S06-11): a one-use link shown as a QR on a device already on the account. The new browser makes a
 * passkey (pending) and keeps a claim secret in a cookie; the old device's Face ID mines `addPasskey`; then only that
 * new browser collects its session.
 */
export const deviceJoin = app.table("device_join", {
  id: text().primaryKey(),
  accountId: uuid()
    .notNull()
    .references(() => account.id),
  codeHash: text().notNull().unique(),
  state: text()
    .$type<"waiting" | "joined" | "adding" | "added" | "cancelled" | "failed">()
    .notNull()
    .default("waiting"),
  credentialId: text(),
  deviceName: text(),
  claimHash: text(),
  userOpHash: text(),
  expiresAt: at().notNull(),
  createdAt: created(),
  addedAt: at(),
})

// ------------------------------------------------------------------ invoices (S06b)

/** What the sender typed, kept while it is a draft and as the base of a corrected copy. Money in base units. */
export type InvoiceDraft = {
  from: { name: string; business?: string; address?: string }
  client: { name: string; email?: string; address?: string }
  lines: { description: string; quantity: number; unitPrice: string }[]
  due: { kind: "receipt" | "7" | "14" | "30" | "date"; date: string }
  note?: string
  reminders: boolean
}

/**
 * An invoice (acceptance/S06b.md D-S06b-1, D-S06b-3). A draft is only `draft`; signing fixes the number, the snapshot
 * exactly as signed and the typed-data fields, which never change afterwards. Status, the client's email, reminders
 * and times are metadata outside the signature. `chainId` is the invoice's EIP-712 hash on `Invoices`.
 */
export const invoice = app.table(
  "invoice",
  {
    /** The public address `/i/<id>`: 6 characters, no look-alikes. */
    id: text().primaryKey(),
    accountId: uuid()
      .notNull()
      .references(() => account.id),
    status: text()
      .$type<"draft" | "open" | "paid" | "cancelled" | "refunded">()
      .notNull()
      .default("draft"),
    draft: jsonb().$type<InvoiceDraft>().notNull(),
    /** An AI app's name when it drafted this (D28). */
    draftedBy: text(),
    number: integer(),
    clientEmail: text(),
    remindersOn: boolean().notNull().default(false),
    // ---- signed (set once, at signing)
    snapshot: text(),
    chainId: text().unique(),
    issuer: text(),
    amount: money(),
    contentHash: text(),
    issuedAt: at(),
    dueAt: at(),
    /** The due date as the paper shows it (YYYY-MM-DD, Lagos). */
    dueDate: text(),
    /** The chain id of the invoice this one corrects, and ours. */
    replaces: text(),
    replacesId: text(),
    replacedById: text(),
    epoch: bigint({ mode: "bigint" }),
    salt: text(),
    signature: text(),
    publishTx: text(),
    // ---- paying
    /** The payer holding the 10-minute lease ("account:<id>" or "wallet:<address>") and until when. */
    leaseHolder: text(),
    leaseUntil: at(),
    /** A wallet's prepared payment: its address, deadline and signature (relayed by the worker). */
    walletFrom: text(),
    walletValidBefore: bigint({ mode: "bigint" }),
    walletAuthSig: text(),
    walletDeviceId: uuid(),
    payer: text(),
    payerAccountId: uuid(),
    paidAt: at(),
    paidTx: text(),
    cancelledAt: at(),
    cancelTx: text(),
    refundTx: text(),
    refundedAt: at(),
    openedAt: at(),
    createdAt: created(),
    updatedAt: at().notNull().defaultNow(),
  },
  (t) => [
    index("invoice_account").on(t.accountId, t.createdAt),
    // a draft being signed holds its number too, so only signed ones must be unique
    uniqueIndex("invoice_account_number")
      .on(t.accountId, t.number)
      .where(sql`${t.status} <> 'draft'`),
    index("invoice_open").on(t.status).where(sql`${t.status} = 'open'`),
  ],
)

/** The sender's timeline: made, sent, opened, each reminder, paid, cancelled, replaced, given back. */
export const invoiceEvent = app.table(
  "invoice_event",
  {
    id: uuid().primaryKey().defaultRandom(),
    invoiceId: text()
      .notNull()
      .references(() => invoice.id),
    kind: text()
      .$type<
        | "signed"
        | "emailed"
        | "opened"
        | "reminder"
        | "paid"
        | "cancelled"
        | "replaced"
        | "refunded"
        | "reminders-off"
      >()
      .notNull(),
    values: jsonb().$type<Record<string, string>>().notNull().default({}),
    dedupe: text().notNull().unique(),
    at: at().notNull().defaultNow(),
  },
  (t) => [index("invoice_event_invoice").on(t.invoiceId, t.at)],
)

/** Reminders planned at signing (D-S06b-9); the worker sends each due one after checking the chain. */
export const invoiceReminder = app.table(
  "invoice_reminder",
  {
    id: uuid().primaryKey().defaultRandom(),
    invoiceId: text()
      .notNull()
      .references(() => invoice.id),
    dueAt: at().notNull(),
    /** `scheduled` from the plan; `manual` is Remind now. */
    kind: text().$type<"scheduled" | "manual">().notNull().default("scheduled"),
    status: text().$type<"planned" | "sent" | "skipped">().notNull().default("planned"),
    reason: text(),
    sentAt: at(),
    createdAt: created(),
  },
  (t) => [
    index("invoice_reminder_due").on(t.dueAt).where(sql`${t.status} = 'planned'`),
    index("invoice_reminder_invoice").on(t.invoiceId),
  ],
)

/** Stop this shop on this card (A26, D-S06b-11): the gateway declines it before any hold. */
export const cardShopBlock = app.table(
  "card_shop_block",
  {
    cardId: text()
      .notNull()
      .references(() => card.id),
    /** The shop's descriptor, trimmed and lowercased. */
    shopKey: text().notNull(),
    shop: text().notNull(),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.cardId, t.shopKey] })],
)

// ------------------------------------------------------------------ ops (S07)

/**
 * The operator's switches (acceptance/S07.md D-S07-3): `paying` and `card-purchases`. A row that is off stops new
 * payments or new card purchases; nothing that gives money back reads it. A biller's switch is its catalogue row.
 */
export const opsSwitch = app.table("ops_switch", {
  key: text().$type<"paying" | "card-purchases">().primaryKey(),
  on: boolean().notNull().default(true),
  /** Shown on `/status` and beside the refusal while off. */
  reason: text(),
  byAccountId: uuid().references(() => account.id),
  at: created(),
})

/**
 * Every operator change, prepared then run once after a fresh passkey over it (D-S07-2). The row is the audit log:
 * it is never deleted, and `act` runs the stored action and params, never what the request carries.
 */
export const opsAction = app.table(
  "ops_action",
  {
    id: uuid().primaryKey().defaultRandom(),
    operatorId: uuid()
      .notNull()
      .references(() => account.id),
    action: text().notNull(),
    params: jsonb().notNull(),
    reason: text().notNull(),
    challengeId: uuid().notNull(),
    state: text()
      .$type<"prepared" | "running" | "done" | "failed" | "expired">()
      .notNull()
      .default("prepared"),
    result: jsonb(),
    tx: text(),
    createdAt: created(),
    doneAt: at(),
  },
  (t) => [index("ops_action_recent").on(t.createdAt)],
)
