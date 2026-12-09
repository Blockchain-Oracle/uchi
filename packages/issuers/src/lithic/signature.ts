/**
 * Lithic signs every approval request and every notice the "standard webhooks" way: HMAC-SHA256 over
 * `id.timestamp.body` with the base64 secret after its `whsec_` prefix, sent as `v1,<base64>` (several, space
 * separated, while a secret rotates). Checked on the raw body, before anything is parsed.
 */
import { createHmac, timingSafeEqual } from "node:crypto"

/** How far a request's timestamp may sit from our clock: older ones are replays. */
export const SIGNATURE_TOLERANCE_S = 300

export type SignatureHeaders = {
  id: string | undefined
  timestamp: string | undefined
  signature: string | undefined
}

export type SignatureCheck = { ok: true } | { ok: false; why: "missing" | "stale" | "mismatch" }

export function checkSignature(
  secret: string,
  h: SignatureHeaders,
  rawBody: string,
  nowS = Math.floor(Date.now() / 1000),
): SignatureCheck {
  if (!h.id || !h.timestamp || !h.signature) return { ok: false, why: "missing" }
  const ts = Number(h.timestamp)
  if (!Number.isFinite(ts) || Math.abs(nowS - ts) > SIGNATURE_TOLERANCE_S)
    return { ok: false, why: "stale" }
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64")
  const want = createHmac("sha256", key).update(`${h.id}.${h.timestamp}.${rawBody}`).digest()
  for (const part of h.signature.split(" ")) {
    const [version, value] = part.split(",")
    if (version !== "v1" || !value) continue
    const got = Buffer.from(value, "base64")
    if (got.length === want.length && timingSafeEqual(got, want)) return { ok: true }
  }
  return { ok: false, why: "mismatch" }
}
