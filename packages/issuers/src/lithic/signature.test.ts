import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import { test } from "node:test"
import { checkSignature } from "./signature.ts"

const secret = `whsec_${Buffer.from("a test secret of some length").toString("base64")}`
const sign = (id: string, ts: string, body: string) =>
  `v1,${createHmac("sha256", Buffer.from(secret.slice(6), "base64"))
    .update(`${id}.${ts}.${body}`)
    .digest("base64")}`

test("a signed request passes; a changed body, an old one or none fail", () => {
  const now = 1_765_300_000
  const body = '{"token":"t1","amount":25}'
  const h = { id: "msg_1", timestamp: String(now), signature: sign("msg_1", String(now), body) }
  assert.deepEqual(checkSignature(secret, h, body, now), { ok: true })
  // a rotated secret sends two: any one valid passes
  assert.deepEqual(
    checkSignature(secret, { ...h, signature: `v1,AAAA ${h.signature}` }, body, now),
    { ok: true },
  )
  assert.deepEqual(checkSignature(secret, h, body.replace("25", "2500"), now), {
    ok: false,
    why: "mismatch",
  })
  assert.deepEqual(checkSignature(secret, h, body, now + 301), { ok: false, why: "stale" })
  assert.deepEqual(checkSignature(secret, { ...h, signature: undefined }, body, now), {
    ok: false,
    why: "missing",
  })
})
