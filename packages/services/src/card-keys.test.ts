import assert from "node:assert/strict"
import { test } from "node:test"
import type { Hex } from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { cardKeyAddress, cardKeyPrivate, cardKeysXpub, holdIdOf } from "./card-keys.ts"

const master = `0x${"ab".repeat(32)}` as Hex

test("the web's public side gives the same address the gateway signs with", () => {
  const xpub = cardKeysXpub(master)
  for (const i of [1, 2, 77]) {
    assert.equal(cardKeyAddress(xpub, i), privateKeyToAccount(cardKeyPrivate(i, master)).address)
  }
  assert.notEqual(cardKeyAddress(xpub, 1), cardKeyAddress(xpub, 2))
})

test("a hold id is stable per issuer purchase and differs between purchases", () => {
  assert.equal(holdIdOf("lithic", "t1", master), holdIdOf("lithic", "t1", master))
  assert.notEqual(holdIdOf("lithic", "t1", master), holdIdOf("lithic", "t2", master))
  assert.match(holdIdOf("lithic", "t1", master), /^0x[0-9a-f]{64}$/)
})
