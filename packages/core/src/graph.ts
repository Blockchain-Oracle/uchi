/**
 * The availability graph for paying a bill: who may do what, and when not, which condition says why and where the
 * fix is. Facts and copy come from `product-fidelity/capability-graph.yaml`; the words live in `@uchi/i18n` under
 * `condition.<id>` (and `condition.<id>.fix`). The same `can()` runs on the server, which enforces it, and in the
 * browser, which draws it, so no screen has its own availability `if`.
 */
import { formatBillAmount, formatNaira, formatUsd } from "./money.ts"

/** Where a condition's fix takes the person. */
export type Fix =
  | { kind: "field"; target: string }
  | { kind: "action"; target: string }
  | { kind: "place"; target: string }
  | { kind: "dialog"; target: string }

const field = (target: string): Fix => ({ kind: "field", target })
const action = (target: string): Fix => ({ kind: "action", target })
const place = (target: string): Fix => ({ kind: "place", target })
const dialog = (target: string): Fix => ({ kind: "dialog", target })

/**
 * Every condition S02 can show. `fix` null means the line explains and nothing is to be pressed; `alt` is a second
 * way out (Ask someone to pay). `note` marks a cost the person accepts rather than a block.
 */
export const CONDITIONS = {
  // billers and the name check
  "biller-unavailable": { fix: null },
  "biller-off": { fix: place("/status") },
  "name-not-found": { fix: field("number") },
  "name-check-unavailable": { fix: action("retry") },
  // VTpass's own system failing, for every biller and number (S07): Status says since when
  "provider-down": { fix: place("/status") },
  "name-check-none": { fix: null },
  "test-number-no-name": { fix: null },
  // amounts and quotes
  "below-minimum": { fix: field("amount") },
  "above-maximum": { fix: field("amount") },
  "over-payment-limit": { fix: field("amount") },
  "over-held-limit": { fix: place("/activity?status=active") },
  "not-enough-dollars": { fix: dialog("add-money"), alt: dialog("ask") },
  "rate-unavailable": { fix: action("retry") },
  "quote-expired": { fix: action("requote") },
  "price-moved": { fix: action("confirm-price") },
  "in-flight": { fix: place("/payments/{id}") },
  paused: { fix: place("/status") },
  "starter-pending": { fix: null },
  "starter-empty": { fix: dialog("add-money#faucet") },
  "sponsor-limit": { fix: null },
  "sponsor-low": { fix: null },
  // accounts and signing
  "no-account": { fix: null, note: true },
  "passkeys-unsupported": { fix: null },
  "signature-cancelled": { fix: action("retry") },
  "session-expired": { fix: action("sign-in-here") },
  "another-tab": { fix: null },
  // Aevum making no blocks (10 Dec 23:04): nothing on chain can go through, so nothing is started
  "aevum-stopped": { fix: place("/status") },
  "payment-in-flight": { fix: place("/payments/{id}") },
  // Send (dollars out to any address)
  "send-address-invalid": { fix: field("to") },
  "send-address-self": { fix: field("to") },
  "send-address-stuck": { fix: field("to") },
  // after paying
  "token-not-yours": { fix: action("sign-in") },
  "provider-terms-changed": { fix: action("pay-again") },
  "not-yet-reclaimable": { fix: null },
  // the card
  "card-max": { fix: place("/card") },
  "issuer-down": { fix: action("retry") },
  "card-terms": { fix: field("limit") },
  "card-not-live": { fix: null },
  // pay links and wallets (acceptance/S04.md)
  "link-being-paid": { fix: null },
  "link-paid": { fix: null },
  "link-expired": { fix: null },
  "link-cancelled": { fix: null },
  "link-replaced": { fix: place("/p/{newId}") },
  "link-not-yours": { fix: action("sign-in") },
  "name-changed": { fix: null },
  "wallet-not-enough": { fix: dialog("add-money#faucet") },
  "wallet-wrong-network": { fix: action("add-network") },
  "wallet-unsupported": { fix: action("pay-face-id") },
  // tap stickers
  "sticker-revoked": { fix: null },
  "card-link-taken": { fix: null },
  "card-link-ended": { fix: null },
  "card-not-yours": { fix: null },
  "sticker-kind": { fix: null },
  "sticker-limit": { fix: null },
  // AI apps and their allowances (acceptance/S05.md; contract errors map one to one)
  "no-allowance": { fix: place("/connect?grant={grant}") },
  "connect-expired": { fix: null },
  "allowance-exceeded": { fix: place("/autopay/{id}#change"), alt: action("pay-link") },
  "over-max-per-spend": { fix: place("/autopay/{id}#change"), alt: action("pay-link") },
  "lifetime-exceeded": { fix: place("/autopay/{id}#change") },
  "bill-not-in-allowance": { fix: place("/autopay/{id}#change"), alt: action("pay-link") },
  "allowance-not-active": { fix: place("/autopay/{id}#change") },
  "allowance-stopped": { fix: place("/connect?grant={grant}") },
  "refused-budget-spent": { fix: place("/autopay/{id}#change") },
  "agent-no-card": { fix: place("/autopay/{id}#change") },
  "card-is-agents": { fix: place("/autopay/{grant}") },
  "agent-quote-gone": { fix: action("requote") },
  // auto top-up and the account (acceptance/S06.md)
  "balance-low": { fix: dialog("add-money"), alt: place("/bills/{bill}#ask") },
  "cap-reached": { fix: place("/autopay/{id}#change") },
  "kind-no-schedule": { fix: null },
  "auto-terms": { fix: field("ceiling") },
  "outcome-unknown": { fix: place("/payments/{id}") },
  "tv-due-unknown": { fix: field("when") },
  "last-device": { fix: place("/settings/devices#add") },
  "owed-open": { fix: place("/card/{id}#owed") },
  "device-join-expired": { fix: null },
  "device-gone": { fix: null },
  "purchase-held": { fix: place("/purchases/{id}") },
  // invoices (acceptance/S06b.md)
  "invoice-signed-out": { fix: action("sign-in") },
  "invoice-no-lines": { fix: field("lines") },
  "invoice-amount-range": { fix: field("lines") },
  "invoice-signature-invalid": { fix: null },
  "invoice-own": { fix: action("share") },
  "invoice-cancelled": { fix: null },
  "invoice-paid": { fix: action("receipt") },
  "invoice-being-paid": { fix: null },
  "invoice-wallet-short": { fix: dialog("add-money#faucet") },
  "invoice-reminder-today": { fix: null },
  "invoice-no-email": { fix: field("client.email") },
} as const satisfies Record<string, { fix: Fix | null; alt?: Fix; note?: boolean }>

export type ConditionId = keyof typeof CONDITIONS

export type Verdict =
  | { ok: true; note?: { id: ConditionId; values: Values } }
  | { ok: false; id: ConditionId; values: Values }

type Values = Record<string, string | number>

const ok = (note?: { id: ConditionId; values?: Values }): Verdict =>
  note ? { ok: true, note: { id: note.id, values: note.values ?? {} } } : { ok: true }
const no = (id: ConditionId, values: Values = {}): Verdict => ({ ok: false, id, values })

// ------------------------------------------------------------------ actions

export type Actor = "visitor" | "member"

/** Facts the quote needs, all read fresh by whoever asks. Money in tUSD8 base units, naira in kobo. */
export type QuoteFacts = {
  billerUp: boolean
  billerOn: boolean
  paused: boolean
  /** The rate is missing or older than `RATE_STALE_AFTER_MS`. */
  rateStale: boolean
  kobo: bigint
  minKobo: bigint | null
  maxKobo: bigint | null
  usd: bigint
  maxItemUsd: bigint
  /** The bill's own currency: naira, or the local currency of airtime abroad (`kobo` is then its hundredths). */
  currency?: string
}

/** Facts the Pay press needs. `balance` is `balanceOf` on chain; held money has already left it. */
export type PayFacts = {
  actor: Actor
  paused: boolean
  quoteExpired: boolean
  starter: "none" | "pending" | "confirmed" | "empty"
  balance: bigint
  usd: bigint
  heldNow: bigint
  maxHeldUsd: bigint
  /** A payment of this payer still before Delivered or Refunded, for this number. */
  inFlight: { id: string; last4: string } | null
  /** An operation of this account prepared or being sent (another tab). */
  liveOperation: boolean
  /** Aevum has made no block for AEVUM_STOPPED_MS: what is signed now could only wait. */
  chainStopped?: boolean
  sponsoredToday: number
  sponsoredTodayAll: number
  maxSponsoredPerAccount: number
  maxSponsoredAll: number
  /** The paymaster's deposit at the EntryPoint is under its floor: nothing could be sponsored (S00 review). */
  sponsorLow?: boolean
}

/** Facts Send needs: the balance on chain, where the dollars go, and what else the account is doing. */
export type SendFacts = {
  balance: bigint
  usd: bigint
  /** The address is this account's own. */
  toSelf: boolean
  /** Nothing can come back from the address: zero, the dollar token itself, or one of Uchi's contracts. */
  toStuck: boolean
  /** A payment whose operation is waiting for Face ID or being sent: its dollars haven't left yet. */
  paymentLive: { id: string; last4: string } | null
  /** Any other operation of this account prepared or being sent. */
  liveOperation: boolean
  /** Aevum has made no block for AEVUM_STOPPED_MS: what is signed now could only wait. */
  chainStopped?: boolean
  starter: "none" | "pending" | "confirmed" | "empty"
  sponsoredToday: number
  sponsoredTodayAll: number
  maxSponsoredPerAccount: number
  maxSponsoredAll: number
  sponsorLow: boolean
}

export type TokenFacts = { viewerIsPayer: boolean }

export type ReclaimFacts = { chainHeld: boolean; now: number; deliverBy: number }

export type Ask =
  | { action: "quote"; facts: QuoteFacts }
  | { action: "pay_face_id"; facts: PayFacts }
  | { action: "see_token"; facts: TokenFacts }
  | { action: "reclaim"; facts: ReclaimFacts }
  | { action: "send_out"; facts: SendFacts }

/** May this be done now? The first condition that blocks it, in the order the person would fix them. */
export function can(ask: Ask): Verdict {
  switch (ask.action) {
    case "quote":
      return canQuote(ask.facts)
    case "pay_face_id":
      return canPay(ask.facts)
    case "see_token":
      return ask.facts.viewerIsPayer ? ok() : no("token-not-yours")
    case "reclaim":
      if (!ask.facts.chainHeld) return no("not-yet-reclaimable")
      return ask.facts.now >= ask.facts.deliverBy ? ok() : no("not-yet-reclaimable")
    case "send_out":
      return canSend(ask.facts)
  }
}

function canSend(f: SendFacts): Verdict {
  if (f.toSelf) return no("send-address-self")
  if (f.toStuck) return no("send-address-stuck")
  if (f.chainStopped) return no("aevum-stopped")
  if (f.paymentLive) return no("payment-in-flight", f.paymentLive)
  if (f.liveOperation) return no("another-tab")
  if (f.sponsorLow) return no("sponsor-low")
  if (f.sponsoredTodayAll >= f.maxSponsoredAll || f.sponsoredToday >= f.maxSponsoredPerAccount)
    return no("sponsor-limit")
  if (f.starter === "pending") return no("starter-pending")
  if (f.balance < f.usd)
    return no("not-enough-dollars", { balance: formatUsd(f.balance), total: formatUsd(f.usd) })
  return ok()
}

function canQuote(f: QuoteFacts): Verdict {
  if (f.paused) return no("paused")
  if (!f.billerOn) return no("biller-off")
  if (!f.billerUp) return no("biller-unavailable")
  if (f.rateStale) return no("rate-unavailable")
  if (f.minKobo !== null && f.kobo < f.minKobo)
    return no("below-minimum", { min: formatBillAmount(f.minKobo, f.currency) })
  if (f.maxKobo !== null && f.kobo > f.maxKobo)
    return no("above-maximum", { max: formatBillAmount(f.maxKobo, f.currency) })
  if (f.usd > f.maxItemUsd) return no("over-payment-limit", { limit: formatUsd(f.maxItemUsd) })
  return ok()
}

function canPay(f: PayFacts): Verdict {
  if (f.paused) return no("paused")
  if (f.chainStopped) return no("aevum-stopped")
  if (f.quoteExpired) return no("quote-expired")
  if (f.liveOperation) return no("another-tab")
  if (f.inFlight) return no("in-flight", { id: f.inFlight.id, last4: f.inFlight.last4 })
  if (f.heldNow + f.usd > f.maxHeldUsd)
    return no("over-held-limit", { held: formatUsd(f.heldNow), limit: formatUsd(f.maxHeldUsd) })
  if (f.sponsorLow) return no("sponsor-low")
  if (f.sponsoredTodayAll >= f.maxSponsoredAll || f.sponsoredToday >= f.maxSponsoredPerAccount)
    return no("sponsor-limit")
  if (f.actor === "visitor") {
    // Face ID makes the account; the starter grant decides whether it can pay.
    if (f.starter === "empty") return no("starter-empty")
    return ok({ id: "no-account" })
  }
  if (f.starter === "pending") return no("starter-pending")
  if (f.balance < f.usd)
    return no("not-enough-dollars", { balance: formatUsd(f.balance), total: formatUsd(f.usd) })
  return ok()
}
