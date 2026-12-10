/**
 * An invoice on Aevum (acceptance/S06b.md D-S06b-1, D-S06b-4): its typed data on `Invoices`' domain, its id (the
 * EIP-712 hash), and the ERC-7739 nesting a passkey account needs: the passkey signs the invoice wrapped in a
 * `TypedDataSign` on the account's own domain, so the same passkey's signature can't be replayed for another account.
 */
import { AEVUM_CHAIN_ID, EIP712_DOMAINS } from "@uchi/config"
import {
  type Address,
  concat,
  encodeAbiParameters,
  type Hex,
  hashDomain,
  hashStruct,
  hashTypedData,
  keccak256,
  stringToHex,
  toHex,
} from "viem"
import { addresses } from "./aevum.ts"

export const INVOICE_TYPES = {
  Invoice: [
    { name: "issuer", type: "address" },
    { name: "amount", type: "uint128" },
    { name: "contentHash", type: "bytes32" },
    { name: "issuedAt", type: "uint48" },
    { name: "dueAt", type: "uint48" },
    { name: "replaces", type: "bytes32" },
    { name: "epoch", type: "uint64" },
    { name: "salt", type: "bytes32" },
  ],
} as const

export const INVOICE_TYPE_STRING =
  "Invoice(address issuer,uint128 amount,bytes32 contentHash,uint48 issuedAt,uint48 dueAt,bytes32 replaces,uint64 epoch,bytes32 salt)"

export type ChainInvoice = {
  issuer: Address
  amount: bigint
  contentHash: Hex
  issuedAt: number
  dueAt: number
  replaces: Hex
  epoch: bigint
  salt: Hex
}

export const invoicesDomain = {
  name: EIP712_DOMAINS.invoices.name,
  version: EIP712_DOMAINS.invoices.version,
  chainId: AEVUM_CHAIN_ID,
  verifyingContract: addresses.invoices,
} as const

const DOMAIN_TYPES = {
  EIP712Domain: [
    { name: "name", type: "string" },
    { name: "version", type: "string" },
    { name: "chainId", type: "uint256" },
    { name: "verifyingContract", type: "address" },
  ],
} as const

/** `Invoices.DOMAIN_SEPARATOR()`. */
export const invoicesSeparator = (): Hex =>
  hashDomain({
    domain: { ...invoicesDomain, chainId: BigInt(invoicesDomain.chainId) },
    types: DOMAIN_TYPES,
  })

/** The invoice's struct hash (the ERC-7739 `contents`). */
export const invoiceStructHash = (inv: ChainInvoice): Hex =>
  hashStruct({ data: inv, primaryType: "Invoice", types: INVOICE_TYPES })

/** The invoice's id: `Invoices.idOf`. */
export const invoiceIdOf = (inv: ChainInvoice): Hex =>
  hashTypedData({
    domain: invoicesDomain,
    types: INVOICE_TYPES,
    primaryType: "Invoice",
    message: inv,
  })

/** The invoice as the contract's calls take it (a tuple). */
export const invoiceArg = (inv: ChainInvoice) => ({
  issuer: inv.issuer,
  amount: inv.amount,
  contentHash: inv.contentHash,
  issuedAt: inv.issuedAt,
  dueAt: inv.dueAt,
  replaces: inv.replaces,
  epoch: inv.epoch,
  salt: inv.salt,
})

/**
 * The hash a passkey signs for `account` to sign an app's typed message through ERC-7739: `TypedDataSign` on the
 * account's own domain (`Uchi Account` v1, the account's address, salt 0), nested in the app's domain.
 */
export function erc7739Hash(a: {
  account: Address
  appSeparator: Hex
  contentsHash: Hex
  contentsType: string
  chainId?: number
}): Hex {
  const contentsName = a.contentsType.slice(0, a.contentsType.indexOf("("))
  const typehash = keccak256(
    stringToHex(
      `TypedDataSign(${contentsName} contents,string name,string version,uint256 chainId,address verifyingContract,bytes32 salt)${a.contentsType}`,
    ),
  )
  const domainBytes = encodeAbiParameters(
    [
      { type: "bytes32" },
      { type: "bytes32" },
      { type: "uint256" },
      { type: "address" },
      { type: "bytes32" },
    ],
    [
      keccak256(stringToHex(EIP712_DOMAINS.account.name)),
      keccak256(stringToHex(EIP712_DOMAINS.account.version)),
      BigInt(a.chainId ?? AEVUM_CHAIN_ID),
      a.account,
      `0x${"00".repeat(32)}`,
    ],
  )
  const structHash = keccak256(concat([typehash, a.contentsHash, domainBytes]))
  return keccak256(concat(["0x1901", a.appSeparator, structHash]))
}

/** The account's ERC-1271 signature: the passkey's signature over `erc7739Hash`, then what lets the account rebuild it. */
export function erc7739Wrap(a: {
  passkeySignature: Hex
  appSeparator: Hex
  contentsHash: Hex
  contentsType: string
}): Hex {
  const typeBytes = stringToHex(a.contentsType)
  return concat([
    a.passkeySignature,
    a.appSeparator,
    a.contentsHash,
    typeBytes,
    toHex((typeBytes.length - 2) / 2, { size: 2 }),
  ])
}

/** What the issuer's passkey signs for an invoice (the WebAuthn challenge's hash). */
export const invoiceSigningHash = (inv: ChainInvoice): Hex =>
  erc7739Hash({
    account: inv.issuer,
    appSeparator: invoicesSeparator(),
    contentsHash: invoiceStructHash(inv),
    contentsType: INVOICE_TYPE_STRING,
  })

/** The issuer's full signature for `Invoices`, from the passkey's own (`encodePasskeySignature`). */
export const invoiceSignature = (inv: ChainInvoice, passkeySignature: Hex): Hex =>
  erc7739Wrap({
    passkeySignature,
    appSeparator: invoicesSeparator(),
    contentsHash: invoiceStructHash(inv),
    contentsType: INVOICE_TYPE_STRING,
  })
