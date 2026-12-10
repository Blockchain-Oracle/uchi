/**
 * Agent keys (acceptance/S05.md D-S05-5). Each connected AI app signs its bills with its own key: child
 * `grant.keyIndex` of the parent at `AGENT_KEYS_PATH`, from the agent master seed that only the worker holds. The web
 * holds the parent's public extended key, enough to put the key's address in the allowance the person signs, never
 * to sign a payment. No private key is stored anywhere: the worker derives it when it signs.
 */
import { secp256k1 } from "@noble/curves/secp256k1"
import { AGENT_KEYS_PATH } from "@uchi/config"
import { type Address, bytesToHex, type Hex, hexToBytes } from "viem"
import { HDKey, privateKeyToAccount, publicKeyToAddress } from "viem/accounts"
import { need } from "./env.ts"

/** The seed as written in its file, with or without `0x`. */
const seed = (master: string) =>
  hexToBytes((master.startsWith("0x") ? master : `0x${master}`) as Hex)
const parentOf = (master: string) => HDKey.fromMasterSeed(seed(master)).derive(AGENT_KEYS_PATH)

/** The public side to give the web (`AGENT_KEYS_XPUB`). */
export const agentKeysXpub = (master: string) => parentOf(master).publicExtendedKey

/** An agent key's address from the public side alone. */
export function agentKeyAddress(index: number, xpub = need("AGENT_KEYS_XPUB")): Address {
  const child = HDKey.fromExtendedKey(xpub).deriveChild(index)
  if (!child.publicKey) throw new Error("no public key")
  return publicKeyToAddress(
    bytesToHex(secp256k1.ProjectivePoint.fromHex(child.publicKey).toRawBytes(false)),
  )
}

let parent: HDKey | null = null
/** An agent key as a viem account (the worker only). */
export function agentKeyAccount(index: number, master = need("AGENT_KEY_MASTER")) {
  parent ??= parentOf(master)
  const child = parent.deriveChild(index)
  if (!child.privateKey) throw new Error("no private key")
  return privateKeyToAccount(bytesToHex(child.privateKey))
}
