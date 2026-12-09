/**
 * Card keys. Each card signs its holds with its own key: child `keyIndex` of the parent at `CARD_KEYS_PATH`, from
 * the card-key master seed that only the gateway holds. The web holds the parent's public extended key, enough to
 * know a card key's address (it goes in the allowance the person signs) but never to sign a hold.
 */
import { createHmac } from "node:crypto"
import { secp256k1 } from "@noble/curves/secp256k1"
import { CARD_KEYS_PATH } from "@uchi/config"
import { type Address, bytesToHex, type Hex, hexToBytes } from "viem"
import { HDKey, privateKeyToAccount, publicKeyToAddress } from "viem/accounts"
import { need } from "./env.ts"

const parentOf = (master: Hex) => HDKey.fromMasterSeed(hexToBytes(master)).derive(CARD_KEYS_PATH)

/** The public side to give the web (`CARD_KEYS_XPUB`). */
export const cardKeysXpub = (master: Hex) => parentOf(master).publicExtendedKey

/** A card key's address from the public side alone. */
export function cardKeyAddress(xpub: string, index: number): Address {
  const child = HDKey.fromExtendedKey(xpub).deriveChild(index)
  if (!child.publicKey) throw new Error("no public key")
  // HD keys are compressed; an address hashes the uncompressed point
  return publicKeyToAddress(
    bytesToHex(secp256k1.ProjectivePoint.fromHex(child.publicKey).toRawBytes(false)),
  )
}

let parent: HDKey | null = null
/** A card key's private key (the gateway only). */
export function cardKeyPrivate(index: number, master = need("CARD_KEY_MASTER") as Hex): Hex {
  parent ??= parentOf(master)
  const child = parent.deriveChild(index)
  if (!child.privateKey) throw new Error("no private key")
  return bytesToHex(child.privateKey)
}

/** The card key as a viem account, for signing holds and its own revoke. */
export const cardKeyAccount = (index: number) => privateKeyToAccount(cardKeyPrivate(index))

/**
 * A purchase's hold id: a salted hash of the issuer's id for it, so the chain never shows the issuer's token and
 * the same purchase always maps to the same hold (a repeated request can't hold twice).
 */
export function holdIdOf(
  issuer: string,
  issuerToken: string,
  master = need("CARD_KEY_MASTER"),
): Hex {
  return `0x${createHmac("sha256", Buffer.from(master.slice(2), "hex"))
    .update(`hold:${issuer}:${issuerToken}`)
    .digest("hex")}`
}
