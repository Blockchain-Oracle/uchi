/**
 * What Uchi's contracts enforce, fixed at deploy. The deploy script reads every number here; the app reads the same
 * numbers to explain a refusal before it happens. Money is in tUSD8 base units (6 decimals); times in seconds.
 *
 * Limits can later be lowered or raised by the admin, but never above their ceilings, which are immutable.
 */

const USD = 1_000_000n

/** The four limits each escrow enforces, and the ceilings the admin can never raise them past. */
export type HeldMoneyLimits = {
  /** The most one bill or one card purchase can hold. */
  maxItem: bigint
  /** The most one account can have held at once. */
  maxHeldPerAccount: bigint
  /** The most the contract can hold for everyone at once. */
  maxHeldTotal: bigint
  /** The most that can go on to settlement in one UTC day. */
  maxSettledPerDay: bigint
}

export const BILL_LIMITS: HeldMoneyLimits = {
  maxItem: 100n * USD,
  maxHeldPerAccount: 200n * USD,
  maxHeldTotal: 5_000n * USD,
  maxSettledPerDay: 2_000n * USD,
}

export const BILL_CEILINGS: HeldMoneyLimits = {
  maxItem: 1_000n * USD,
  maxHeldPerAccount: 2_000n * USD,
  maxHeldTotal: 50_000n * USD,
  maxSettledPerDay: 20_000n * USD,
}

export const CARD_LIMITS: HeldMoneyLimits = { ...BILL_LIMITS }
export const CARD_CEILINGS: HeldMoneyLimits = { ...BILL_CEILINGS }

/** Bounds a quote's delivery window must sit inside (the app uses `DELIVERY_WINDOW_MS`, 30 minutes). */
export const BILL_DELIVER_WINDOW_S = { min: 2 * 60, max: 48 * 60 * 60 } as const
/** After a bill's delivery deadline, how long a delivered bill can still be refunded from the reserve. */
export const BILL_REFUND_WINDOW_S = 30 * 24 * 60 * 60

/** Bounds a card hold's life must sit inside. Hotels and car rental may hold up to 31 days. */
export const CARD_HOLD_LIFE_S = { min: 60, max: 31 * 24 * 60 * 60 } as const
/** The hold life the card gateway asks for by default. */
export const CARD_HOLD_LIFE_DEFAULT_S = 8 * 24 * 60 * 60
/** After a hold was made, how long a charge can still be refunded from the reserve. */
export const CARD_REFUND_WINDOW_S = 180 * 24 * 60 * 60

/** Allowance periods the contract accepts (fixed blocks counted from the allowance's start). */
export const ALLOWANCE_PERIODS_S = {
  day: 24 * 60 * 60,
  week: 7 * 24 * 60 * 60,
  thirtyDays: 30 * 24 * 60 * 60,
} as const

/** The most the paymaster lends one operation, in wei of tQDAY. */
export const PAYMASTER_MAX_COST_PER_OP_WEI = 50_000_000_000_000_000n
/** What the deploy puts on deposit for the paymaster at the EntryPoint, in wei of tQDAY. */
export const PAYMASTER_DEPOSIT_WEI = 50_000_000_000_000_000n

/** How long the admin role waits before it can change hands. */
export const ADMIN_TRANSFER_DELAY_S = 24 * 60 * 60

/** EIP-712 domains, for signing in the app and the worker. */
export const EIP712_DOMAINS = {
  billEscrow: { name: "Uchi BillEscrow", version: "1" },
  allowances: { name: "Uchi Allowances", version: "1" },
  account: { name: "Uchi Account", version: "1" },
  paymaster: { name: "Uchi Paymaster", version: "1" },
  invoices: { name: "Uchi Invoices", version: "1" },
} as const

/**
 * Kinds of shop: bit k of an allowance's `shopKinds` allows kind k. The card gateway maps the issuer's merchant
 * category to one of these; the person switches the first five on or off.
 */
export const SHOP_KINDS = {
  subscriptions: 0,
  groceries: 1,
  foodAndDrink: 2,
  travel: 3,
  everythingElse: 4,
  gambling: 5,
  cash: 6,
} as const
/** Never allowed, whatever the person chooses (also blocked on the card at the issuer). */
export const SHOP_KINDS_ALWAYS_OFF = [SHOP_KINDS.gambling, SHOP_KINDS.cash] as const

/** Which key is the refund reserve: it approves each escrow for a bounded amount, and refunds after a delivery or a
 * charge are pulled from it. On testnet it is the settlement key, so money settled comes back the same way. */
export const REFUND_RESERVE_KEY = "settlement" as const
/** What the reserve approves each escrow for, at most. */
export const REFUND_RESERVE_APPROVAL = 2_000n * USD

/** Which key holds which role (by `UCHI_ADDRESSES` name), granted by the deploy. */
export const CONTRACT_ROLES = {
  billEscrow: {
    QUOTER_ROLE: ["quoter"],
    FULFILLER_ROLE: ["fulfiller"],
    REFUNDER_ROLE: ["refunder"],
    PAUSER_ROLE: ["deployer"],
  },
  cardHolds: {
    SETTLER_ROLE: ["cardSettler"],
    REFUNDER_ROLE: ["refunder"],
    PAUSER_ROLE: ["deployer"],
  },
} as const
