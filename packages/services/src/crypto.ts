/** AES-256-GCM for secrets at rest (tokens, PINs, the provider answers that carry them), and random ids. */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"
import { env } from "./env.ts"

let cachedKey: Buffer | null = null
const key = () => {
  if (!cachedKey) {
    cachedKey = Buffer.from(env.secretsKey(), "base64")
    if (cachedKey.length !== 32) throw new Error("SECRETS_KEY must be 32 bytes, base64")
  }
  return cachedKey
}

/** "v1.<iv>.<tag>.<ciphertext>", base64url parts. */
export function encrypt(plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key(), iv)
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()])
  return ["v1", iv, cipher.getAuthTag(), body]
    .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
    .join(".")
}

export function decrypt(sealed: string): string {
  const [v, iv, tag, body] = sealed.split(".")
  if (v !== "v1" || !iv || !tag || !body) throw new Error("not a sealed value")
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"))
  decipher.setAuthTag(Buffer.from(tag, "base64url"))
  return Buffer.concat([
    decipher.update(Buffer.from(body, "base64url")),
    decipher.final(),
  ]).toString("utf8")
}

export const sealJson = (v: unknown) => encrypt(JSON.stringify(v))
export const openJson = <T>(sealed: string): T => JSON.parse(decrypt(sealed)) as T

const ALPHABET = "abcdefghijkmnopqrstuvwxyz23456789"
/** A short random id with a prefix: `p_7k2m…`. No look-alike characters. */
export function newId(prefix: string, length = 16): string {
  const bytes = randomBytes(length)
  let s = ""
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length]
  return `${prefix}_${s}`
}

export const random32 = () => `0x${randomBytes(32).toString("hex")}` as `0x${string}`
export const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex")
export const randomToken = () => randomBytes(32).toString("base64url")
