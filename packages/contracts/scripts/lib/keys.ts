// Keys for the deploy and the walk, read from ~/.uchi/ in this process only: never printed, never on a command line,
// never written anywhere but their own mode-600 file.
import { randomBytes } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { UCHI_KEY_FILES, type UchiKeyRole } from "@uchi/config"
import type { Hex } from "viem"

const HEX32 = /^0x[0-9a-fA-F]{64}$/

/** The private key of one of Uchi's roles (a `cast wallet new --json` file). */
export function keyOf(role: UchiKeyRole): Hex {
  const file = join(homedir(), ".uchi", UCHI_KEY_FILES[role])
  const key: string = JSON.parse(readFileSync(file, "utf8")).data[0].private_key
  if (!HEX32.test(key)) throw new Error(`${UCHI_KEY_FILES[role]} has no usable key`)
  return key as Hex
}

/**
 * The walk's own throwaway keys: a software passkey (P-256) standing in for a phone, an outside wallet that pays a
 * bill by authorization, and one card key. Made once with the system's randomness and kept in ~/.uchi/walk.json.
 */
export type WalkKeys = { passkey: Hex; payer: Hex; cardKey: Hex }

const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n
const SECP_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n

function scalar(order: bigint): Hex {
  for (;;) {
    const k = BigInt(`0x${randomBytes(32).toString("hex")}`)
    if (k > 0n && k < order) return `0x${k.toString(16).padStart(64, "0")}`
  }
}

export function walkKeys(): WalkKeys {
  const file = join(homedir(), ".uchi", "walk.json")
  if (!existsSync(file)) {
    const fresh: WalkKeys = {
      passkey: scalar(P256_N),
      payer: scalar(SECP_N),
      cardKey: scalar(SECP_N),
    }
    writeFileSync(file, JSON.stringify(fresh), { mode: 0o600, flag: "wx" })
  }
  const keys = JSON.parse(readFileSync(file, "utf8")) as WalkKeys
  for (const k of Object.values(keys))
    if (!HEX32.test(k)) throw new Error("walk.json has an unusable key")
  return keys
}
