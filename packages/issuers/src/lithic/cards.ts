/**
 * Lithic's cards and purchases, behind the calls Uchi needs. Card responses carry the number and security code in
 * the test system: they are dropped here, before any caller sees the object. The one place a number is read is the
 * test network's simulated purchase or refund, which Lithic accepts only with the number (`simulatePurchase`,
 * `simulateRefund`): those refuse to run outside the test system, and the number is never returned or logged.
 */
import type { Lithic } from "./client.ts"

export type LithicCardState =
  | "OPEN"
  | "PAUSED"
  | "CLOSED"
  | "PENDING_FULFILLMENT"
  | "PENDING_ACTIVATION"

/** A card with its number and security code already removed. */
export type LithicCard = {
  token: string
  last_four: string
  exp_month: string
  exp_year: string
  state: LithicCardState
  memo?: string
  spend_limit: number
  spend_limit_duration: string
}

const safe = (c: Record<string, unknown>): LithicCard => {
  const { pan: _pan, cvv: _cvv, ...rest } = c
  return rest as unknown as LithicCard
}

export async function createCard(
  call: Lithic,
  input: {
    memo: string
    state?: "OPEN" | "PAUSED"
    /** A single-use card: the issuer closes it after its first approved purchase. */
    single?: boolean
    tags?: Record<string, string>
  },
): Promise<LithicCard> {
  const c = await call<Record<string, unknown>>("POST", "/cards", {
    type: input.single ? "SINGLE_USE" : "VIRTUAL",
    memo: input.memo,
    // no limit at the issuer: every purchase reaches Uchi's gateway, and every decline is a refusal on Aevum with
    // its reason (the most per purchase is enforced there, on every hold)
    state: input.state ?? "OPEN",
    tags: { app: "uchi", ...input.tags },
  })
  return safe(c)
}

export async function getCard(call: Lithic, token: string): Promise<LithicCard> {
  return safe(await call<Record<string, unknown>>("GET", `/cards/${token}`))
}

/** Freeze (`PAUSED`), unfreeze (`OPEN`) or end (`CLOSED`, final), and the mirror of the most per purchase. */
export async function updateCard(
  call: Lithic,
  token: string,
  change: { state?: "OPEN" | "PAUSED" | "CLOSED"; spendLimitCents?: number; memo?: string },
): Promise<LithicCard> {
  const c = await call<Record<string, unknown>>("PATCH", `/cards/${token}`, {
    ...(change.state ? { state: change.state } : {}),
    ...(change.spendLimitCents !== undefined
      ? { spend_limit: change.spendLimitCents, spend_limit_duration: "TRANSACTION" }
      : {}),
    ...(change.memo ? { memo: change.memo } : {}),
  })
  return safe(c)
}

/**
 * A one-time session for Lithic's own card-details frames: the browser loads
 * `{base}/embed?session=…&type=PAN|EXP_MONTH|EXP_YEAR|CVV`. The number never passes through us.
 */
export async function detailsSession(
  call: Lithic,
  token: string,
  targetOrigin: string,
  expiresInS = 300,
): Promise<{ session: string; expiresAt: number }> {
  const expiresAt = Math.floor(Date.now() / 1000) + expiresInS
  const r = await call<{ session: string }>("POST", `/cards/${token}/embed`, {
    type: "CARD_EMBED",
    target_origin: targetOrigin,
    expiration: expiresAt,
  })
  return { session: r.session, expiresAt }
}

// ------------------------------------------------------------------ purchases, read back

export type LithicEventType =
  | "AUTHORIZATION"
  | "AUTHORIZATION_ADVICE"
  | "AUTHORIZATION_EXPIRY"
  | "AUTHORIZATION_REVERSAL"
  | "BALANCE_INQUIRY"
  | "CLEARING"
  | "CORRECTION_CREDIT"
  | "CORRECTION_DEBIT"
  | "CREDIT_AUTHORIZATION"
  | "CREDIT_AUTHORIZATION_ADVICE"
  | "FINANCIAL_AUTHORIZATION"
  | "FINANCIAL_CREDIT_AUTHORIZATION"
  | "RETURN"
  | "RETURN_REVERSAL"

export type LithicTransaction = {
  token: string
  card_token: string
  status: "PENDING" | "SETTLED" | "DECLINED" | "VOIDED" | "EXPIRED"
  result: string
  amounts?: {
    hold?: { amount: number } | null
    settlement?: { amount: number } | null
    cardholder?: { amount: number } | null
  }
  merchant?: { descriptor?: string; mcc?: string }
  events: {
    token: string
    type: LithicEventType
    amount: number
    result: string
    created: string
    detailed_results?: string[]
  }[]
  created: string
}

export const getTransaction = (call: Lithic, token: string) =>
  call<LithicTransaction>("GET", `/transactions/${token}`)

export const listTransactions = (call: Lithic, cardToken: string, beginIso?: string) =>
  call<{ data: LithicTransaction[]; has_more: boolean }>(
    "GET",
    `/transactions?card_token=${cardToken}&page_size=100${beginIso ? `&begin=${encodeURIComponent(beginIso)}` : ""}`,
  )

// ------------------------------------------------------------------ the test network's shop

const testOnly = (sandbox: boolean) => {
  if (!sandbox) throw new Error("simulated purchases run on the test system only")
}

/** The number, read in-process for Lithic's simulator and never kept. */
async function numberOf(call: Lithic, cardToken: string): Promise<string> {
  const c = await call<{ pan?: string }>("GET", `/cards/${cardToken}`)
  if (!c.pan) throw new Error("the test system returned no card number")
  return c.pan
}

/** A test purchase: Lithic's simulator asks our gateway exactly as a shop's terminal would. */
export async function simulatePurchase(
  call: Lithic,
  sandbox: boolean,
  input: { cardToken: string; cents: number; shop: string; mcc: string },
): Promise<{ token: string }> {
  testOnly(sandbox)
  const pan = await numberOf(call, input.cardToken)
  const r = await call<{ token: string }>("POST", "/simulate/authorize", {
    amount: input.cents,
    descriptor: input.shop,
    mcc: input.mcc,
    pan,
  })
  return { token: r.token }
}

/** The shop charges: all of it (no amount), less, or more (a tip). */
export async function simulateCharge(
  call: Lithic,
  sandbox: boolean,
  token: string,
  cents?: number,
) {
  testOnly(sandbox)
  return call<{ debugging_request_id: string }>("POST", "/simulate/clearing", {
    token,
    ...(cents !== undefined ? { amount: cents } : {}),
  })
}

/** The shop cancels before charging (or the issuer lets the hold expire). */
export async function simulateCancel(
  call: Lithic,
  sandbox: boolean,
  token: string,
  cents: number,
  type: "AUTHORIZATION_REVERSAL" | "AUTHORIZATION_EXPIRY" = "AUTHORIZATION_REVERSAL",
) {
  testOnly(sandbox)
  return call<{ debugging_request_id: string }>("POST", "/simulate/void", {
    token,
    amount: cents,
    type,
  })
}

/** The shop refunds after charging: a new transaction, settled at once. Its token is kept against the purchase. */
export async function simulateRefund(
  call: Lithic,
  sandbox: boolean,
  input: { cardToken: string; cents: number; shop: string },
): Promise<{ token: string }> {
  testOnly(sandbox)
  const pan = await numberOf(call, input.cardToken)
  const r = await call<{ token: string }>("POST", "/simulate/return", {
    amount: input.cents,
    descriptor: input.shop,
    pan,
  })
  return { token: r.token }
}
