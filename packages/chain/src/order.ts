/**
 * A bill's terms as BillEscrow reads them: the EIP-712 `Order` the quoter signs, its id, and the hashes that bind
 * the recipient and the bill without putting either on chain in the clear.
 */
import { AEVUM_CHAIN_ID, EIP712_DOMAINS } from "@uchi/config"
import {
  type Address,
  encodeAbiParameters,
  type Hex,
  hashTypedData,
  keccak256,
  stringToHex,
  zeroHash,
} from "viem"
import { addresses } from "./aevum.ts"

export type Order = {
  payer: Address
  amount: bigint
  payBy: number
  deliverWindow: number
  recipientHash: Hex
  billHash: Hex
  linkId: Hex
  salt: bigint
}

export const ORDER_TYPES = {
  Order: [
    { name: "payer", type: "address" },
    { name: "amount", type: "uint128" },
    { name: "payBy", type: "uint48" },
    { name: "deliverWindow", type: "uint32" },
    { name: "recipientHash", type: "bytes32" },
    { name: "billHash", type: "bytes32" },
    { name: "linkId", type: "bytes32" },
    { name: "salt", type: "uint256" },
  ],
} as const

export const escrowDomain = {
  name: EIP712_DOMAINS.billEscrow.name,
  version: EIP712_DOMAINS.billEscrow.version,
  chainId: AEVUM_CHAIN_ID,
  verifyingContract: addresses.billEscrow,
} as const

/** What the quoter signs (viem `signTypedData` input). */
export function orderTypedData(order: Order) {
  return {
    domain: escrowDomain,
    types: ORDER_TYPES,
    primaryType: "Order" as const,
    message: order,
  }
}

/** The order id: equal to `BillEscrow.hashOrder(order)` on chain. */
export function hashOrder(order: Order): Hex {
  return hashTypedData(orderTypedData(order))
}

/**
 * The recipient, hidden: the service, the meter or phone, and a salt only Uchi knows (never the factory's public
 * salt), so nobody can test a guessed number against the chain.
 */
export function recipientHash(serviceId: string, number: string, privateSalt: Hex): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "string" }, { type: "string" }, { type: "bytes32" }],
      [serviceId, number, privateSalt],
    ),
  )
}

/** Everything the bill promises: recipient, the verified name, the plan, how many, the naira and the quote. */
export function billHash(terms: {
  recipientHash: Hex
  verifiedName: string | null
  plan: string | null
  quantity: number
  kobo: bigint
  quoteId: string
}): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "string" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "string" },
      ],
      [
        terms.recipientHash,
        terms.verifiedName ? keccak256(stringToHex(terms.verifiedName)) : zeroHash,
        terms.plan ?? "",
        BigInt(terms.quantity),
        terms.kobo,
        terms.quoteId,
      ],
    ),
  )
}

/** What the release proves: the biller's reference and the token or PIN, with a salt printed on the receipt. */
export function proofHash(reference: string, secret: string, salt: Hex): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "string" }, { type: "string" }, { type: "bytes32" }],
      [reference, secret, salt],
    ),
  )
}

/** BillEscrow's `Status`, by its number. */
export const ESCROW_STATUS = ["none", "held", "released", "refunded", "reclaimed"] as const
/** BillEscrow's `RefundReason`, by name. */
export const REFUND_REASON = {
  BillerFailed: 0,
  PriceChanged: 1,
  NameChanged: 2,
  Cancelled: 3,
  Other: 4,
} as const
export type RefundReason = keyof typeof REFUND_REASON
