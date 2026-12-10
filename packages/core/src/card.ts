/**
 * The card's rules that don't need a network: which kind of shop a purchase is, what to hold for it, and how a
 * refusal on chain becomes a decline with its reason and its numbers.
 */
import {
  MARGIN_BPS,
  MARGIN_CODES,
  SHOP_KIND_CODES,
  SHOP_KINDS,
  SHOP_KINDS_ALWAYS_OFF,
} from "@uchi/config"
import { ceilToCent } from "./money.ts"

/** tUSD8 base units in one US cent (the issuer counts in cents). */
export const UNITS_PER_CENT = 10_000n

export const unitsFromCents = (cents: number | bigint) => BigInt(cents) * UNITS_PER_CENT
/** Rounded up: the issuer may never be told less than was held. */
export const centsFromUnits = (units: bigint) => (units + UNITS_PER_CENT - 1n) / UNITS_PER_CENT

const inRanges = (code: number, ranges: readonly (readonly [number, number])[]) =>
  ranges.some(([lo, hi]) => code >= lo && code <= hi)

/** The kind of shop (a bit index of the allowance's `shopKinds`) for a merchant category code. */
export function shopKindOf(mcc: string | undefined | null): number {
  const code = Number(mcc)
  if (!Number.isInteger(code)) return SHOP_KINDS.everythingElse
  for (const [name, ranges] of Object.entries(SHOP_KIND_CODES)) {
    if (inRanges(code, ranges)) return SHOP_KINDS[name as keyof typeof SHOP_KINDS]
  }
  return SHOP_KINDS.everythingElse
}

/** Whether a kind of shop is on for a card's `shopKinds` bits (gambling and cash never are). */
export function shopKindOn(shopKinds: number | bigint, kind: number): boolean {
  if ((SHOP_KINDS_ALWAYS_OFF as readonly number[]).includes(kind)) return false
  return ((BigInt(shopKinds) >> BigInt(kind)) & 1n) === 1n
}

/** The bits for the kinds a person turned on; the always-off kinds are dropped whatever was asked. */
export function shopKindsBits(kinds: readonly number[]): number {
  let bits = 0
  for (const k of kinds)
    if (!(SHOP_KINDS_ALWAYS_OFF as readonly number[]).includes(k)) bits |= 1 << k
  return bits
}

/** Whether a shop may charge more than it asked (tips, a final bill): such purchases hold a margin. */
export const takesMargin = (mcc: string | undefined | null) => {
  const code = Number(mcc)
  return Number.isInteger(code) && inRanges(code, MARGIN_CODES)
}

/**
 * What to ask the chain to hold for a purchase: the asked amount, plus the margin (rounded up to the cent) where it
 * applies. The card's most per purchase applies to the asked amount alone; the contract holds the margin only as far
 * as the period, the lifetime and the balance have room, so a margin never turns an allowed purchase into a refusal.
 * A total above what was held is paid by Uchi and owed.
 */
export function heldFor(asked: bigint, mcc: string | undefined | null): bigint {
  if (!takesMargin(mcc)) return asked
  return withMargin(asked)
}

/** An amount with the margin on top, rounded up to the cent. */
export const withMargin = (asked: bigint) =>
  ceilToCent(asked + (asked * BigInt(MARGIN_BPS)) / 10_000n)

/** Why a purchase was declined: the product's own reasons (`flows/card.md` § Declined). */
export type DeclineReason =
  | "card-limit-reached"
  | "over-per-purchase"
  | "shop-kind-off"
  | "not-enough-dollars"
  | "card-frozen"
  | "card-stopped"
  | "card-ended"
  | "card-used"
  | "owed-open"
  | "aevum-late"
  | "card-paused"
  | "not-ours"
  | "shop-stopped"

/** The issuer's result code for each reason (D-S03-6). Our page always shows our reason, not this. */
export const ISSUER_RESULT: Record<DeclineReason, string> = {
  "card-limit-reached": "VELOCITY_EXCEEDED",
  "over-per-purchase": "VELOCITY_EXCEEDED",
  "shop-kind-off": "UNAUTHORIZED_MERCHANT",
  "not-enough-dollars": "INSUFFICIENT_FUNDS",
  "card-frozen": "CARD_PAUSED",
  // Lithic's documented results have no "inactive"; anything off its list declines as a malformed answer
  "card-stopped": "CARD_PAUSED",
  "card-ended": "CARD_PAUSED",
  // a one-purchase card after its purchase
  "card-used": "CARD_PAUSED",
  "owed-open": "INSUFFICIENT_FUNDS",
  "aevum-late": "INSUFFICIENT_FUNDS",
  "card-paused": "INSUFFICIENT_FUNDS",
  "not-ours": "UNAUTHORIZED_MERCHANT",
  // Stop this shop (A26): the person said no to this shop on this card
  "shop-stopped": "UNAUTHORIZED_MERCHANT",
}

/**
 * The key a shop is stopped by on a card: its descriptor as the issuer sends it, trimmed, spaces folded and
 * lowercased, so "UCHI STREAMING" and "Uchi  Streaming " are one shop.
 */
export function shopKeyOf(descriptor: string): string {
  return descriptor.trim().replace(/\s+/g, " ").toLowerCase().slice(0, 80)
}

export type Decline = { reason: DeclineReason; values: Record<string, string> }

const big = (v: unknown) => (typeof v === "bigint" ? v : BigInt(String(v ?? 0)))

/**
 * The declines Aevum itself gave (a mined refusal, or a simulated one when the day's mined refusals are used up).
 * The rest are Uchi's own checks or a slow network, never listed as "refused on Aevum".
 */
export const REFUSED_ON_AEVUM: ReadonlySet<DeclineReason> = new Set<DeclineReason>([
  "card-limit-reached",
  "over-per-purchase",
  "shop-kind-off",
  "not-enough-dollars",
  "card-stopped",
  "card-ended",
  "owed-open",
  "card-paused",
])

/**
 * A refusal from `Allowances.holdWithSig` or `CardHolds.hold` (its custom error's name and arguments) as a
 * decline. Amounts stay base units as strings; the page formats them. Unknown errors are `aevum-late`'s cousin:
 * nothing was taken, try again.
 */
export function declineFromRefusal(errorName: string, args: readonly unknown[]): Decline {
  switch (errorName) {
    case "AllowanceExceeded": {
      // (allowanceId, requested, spent, cap, periodEnd)
      const [, requested, spent, cap, periodEnd] = args
      const left = big(cap) - big(spent)
      return {
        reason: "card-limit-reached",
        values: {
          needed: big(requested).toString(),
          left: (left > 0n ? left : 0n).toString(),
          until: big(periodEnd).toString(),
        },
      }
    }
    case "LifetimeExceeded": {
      const [, requested, spentLifetime, lifetimeCap] = args
      const left = big(lifetimeCap) - big(spentLifetime)
      return {
        reason: "card-limit-reached",
        values: { needed: big(requested).toString(), left: (left > 0n ? left : 0n).toString() },
      }
    }
    case "OverMaxPerSpend": {
      const [, requested, most] = args
      return {
        reason: "over-per-purchase",
        values: { needed: big(requested).toString(), most: big(most).toString() },
      }
    }
    case "ShopKindNotAllowed":
      return { reason: "shop-kind-off", values: { kind: big(args[1]).toString() } }
    case "NotEnoughDollars": {
      const [, balance, requested] = args
      return {
        reason: "not-enough-dollars",
        values: { have: big(balance).toString(), needed: big(requested).toString() },
      }
    }
    case "AllowanceIsRevoked":
      return { reason: "card-stopped", values: {} }
    case "AllowanceNotActive": {
      const [, nowTime, , end] = args
      return {
        reason: big(nowTime) >= big(end) ? "card-ended" : "card-stopped",
        values: { end: big(end).toString() },
      }
    }
    case "OwedOpen":
      return { reason: "owed-open", values: { owed: big(args[1]).toString() } }
    case "IntakeIsPaused":
      return { reason: "card-paused", values: {} }
    default:
      return { reason: "aevum-late", values: { error: errorName } }
  }
}
