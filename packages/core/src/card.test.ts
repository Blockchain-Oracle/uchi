import assert from "node:assert/strict"
import { test } from "node:test"
import { SHOP_KINDS } from "@uchi/config"
import {
  declineFromRefusal,
  heldFor,
  shopKindOf,
  shopKindOn,
  shopKindsBits,
  unitsFromCents,
} from "./card.ts"

test("merchant codes map to the kinds a person switches; unknown is everything else", () => {
  assert.equal(shopKindOf("5411"), SHOP_KINDS.groceries)
  assert.equal(shopKindOf("5812"), SHOP_KINDS.foodAndDrink)
  assert.equal(shopKindOf("4121"), SHOP_KINDS.travel)
  assert.equal(shopKindOf("5815"), SHOP_KINDS.subscriptions)
  assert.equal(shopKindOf("7995"), SHOP_KINDS.gambling)
  assert.equal(shopKindOf("6011"), SHOP_KINDS.cash)
  assert.equal(shopKindOf("8999"), SHOP_KINDS.everythingElse)
  assert.equal(shopKindOf(undefined), SHOP_KINDS.everythingElse)
})

test("gambling and cash stay off whatever is asked", () => {
  const bits = shopKindsBits([SHOP_KINDS.groceries, SHOP_KINDS.gambling, SHOP_KINDS.cash])
  assert.equal(shopKindOn(bits, SHOP_KINDS.groceries), true)
  assert.equal(shopKindOn(bits, SHOP_KINDS.gambling), false)
  assert.equal(shopKindOn(0b1111111, SHOP_KINDS.cash), false)
})

test("a restaurant holds 20% more, rounded up to the cent; a grocer holds what it asked", () => {
  assert.equal(heldFor(unitsFromCents(100), "5812"), unitsFromCents(120))
  assert.equal(heldFor(unitsFromCents(33), "5812"), unitsFromCents(40)) // 39.6 → 40
  assert.equal(heldFor(unitsFromCents(125), "5411"), unitsFromCents(125))
  // capped at the most per purchase, never below what was asked
  // the most per purchase applies to what was asked: the margin rides on top (the contract trims it to the room)
  assert.equal(heldFor(unitsFromCents(50), "5812"), unitsFromCents(60))
})

test("a refusal on chain becomes our reason with its numbers", () => {
  const id = `0x${"1".repeat(64)}`
  const limit = declineFromRefusal("AllowanceExceeded", [
    id,
    1_250_000n,
    4_400_000n,
    5_000_000n,
    1_767_830_400n,
  ])
  assert.deepEqual(limit, {
    reason: "card-limit-reached",
    values: { needed: "1250000", left: "600000", until: "1767830400" },
  })
  assert.equal(declineFromRefusal("OverMaxPerSpend", [id, 3n, 2n]).reason, "over-per-purchase")
  assert.equal(declineFromRefusal("ShopKindNotAllowed", [id, 3]).values.kind, "3")
  assert.equal(declineFromRefusal("AllowanceNotActive", [id, 200n, 0n, 100n]).reason, "card-ended")
  assert.equal(declineFromRefusal("Whatever", []).reason, "aevum-late")
})
