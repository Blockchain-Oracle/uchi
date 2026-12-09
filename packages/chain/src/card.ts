/**
 * What `Allowances` checks for a card, as EIP-712: the allowance the person signs (its id is the card's on-chain
 * identity), the hold the card key signs for each purchase, and the spender's own revoke. Shapes match the deployed
 * contract's typehashes exactly.
 */
import { AEVUM_CHAIN_ID, EIP712_DOMAINS } from "@uchi/config"
import { type Address, type Hex, hashTypedData } from "viem"
import { addresses } from "./aevum.ts"

export type Allowance = {
  account: Address
  spender: Address
  cardKey: Address
  capPerPeriod: bigint
  maxPerSpend: bigint
  lifetimeCap: bigint
  period: number
  start: number
  end: number
  billsRoot: Hex
  shopKinds: bigint
  salt: bigint
}

export const allowancesDomain = {
  name: EIP712_DOMAINS.allowances.name,
  version: EIP712_DOMAINS.allowances.version,
  chainId: AEVUM_CHAIN_ID,
  verifyingContract: addresses.allowances,
} as const

export const ALLOWANCE_TYPES = {
  Allowance: [
    { name: "account", type: "address" },
    { name: "spender", type: "address" },
    { name: "cardKey", type: "address" },
    { name: "capPerPeriod", type: "uint128" },
    { name: "maxPerSpend", type: "uint128" },
    { name: "lifetimeCap", type: "uint128" },
    { name: "period", type: "uint32" },
    { name: "start", type: "uint48" },
    { name: "end", type: "uint48" },
    { name: "billsRoot", type: "bytes32" },
    { name: "shopKinds", type: "uint256" },
    { name: "salt", type: "uint256" },
  ],
} as const

export const HOLD_TYPES = {
  Hold: [
    { name: "allowanceId", type: "bytes32" },
    { name: "holdId", type: "bytes32" },
    { name: "asked", type: "uint128" },
    { name: "amount", type: "uint128" },
    { name: "shopKind", type: "uint8" },
    { name: "expiresAt", type: "uint48" },
    { name: "deadline", type: "uint256" },
  ],
} as const

export const REVOKE_TYPES = {
  RevokeAsSpender: [
    { name: "allowanceId", type: "bytes32" },
    { name: "deadline", type: "uint256" },
  ],
} as const

/** The allowance id: equal to `Allowances.hashAllowance(a)` on chain. */
export function allowanceIdOf(a: Allowance): Hex {
  return hashTypedData({
    domain: allowancesDomain,
    types: ALLOWANCE_TYPES,
    primaryType: "Allowance",
    message: a,
  })
}

export type HoldTerms = {
  allowanceId: Hex
  holdId: Hex
  /** What the shop asked: the card's most per purchase applies to it. */
  asked: bigint
  /** What to hold: asked plus any margin (the contract holds the margin only as far as there is room). */
  amount: bigint
  shopKind: number
  expiresAt: number
  deadline: bigint
}

/** What the card key signs for one purchase (viem `signTypedData` input). */
export function holdTypedData(h: HoldTerms) {
  return { domain: allowancesDomain, types: HOLD_TYPES, primaryType: "Hold" as const, message: h }
}

/** What the card key signs to revoke its own allowance (when the issuer couldn't make the card). */
export function revokeTypedData(allowanceId: Hex, deadline: bigint) {
  return {
    domain: allowancesDomain,
    types: REVOKE_TYPES,
    primaryType: "RevokeAsSpender" as const,
    message: { allowanceId, deadline },
  }
}
