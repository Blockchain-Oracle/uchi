import assert from "node:assert/strict"
import { test } from "node:test"
import {
  canMove,
  IllegalTransition,
  isSettling,
  move,
  type PaymentStatus,
  statusForChain,
} from "./payment.ts"

type P = { id: string; status: PaymentStatus; version: number }

test("every allowed move bumps the version", () => {
  const p: P = { id: "p", status: "signing", version: 1 }
  const held = move(p, "held")
  assert.equal(held.version, 2)
  let cur = held
  for (const s of ["sent", "taking_longer", "delivered", "delivered_after_refund"] as const)
    cur = move(cur, s)
  assert.equal(cur.version, 6)
})

test("illegal moves throw", () => {
  assert.throws(
    () => move<P>({ id: "p", status: "signing", version: 1 }, "delivered"),
    IllegalTransition,
  )
  assert.throws(
    () => move<P>({ id: "p", status: "refunded", version: 1 }, "held"),
    IllegalTransition,
  )
  assert.throws(
    () => move<P>({ id: "p", status: "not_funded", version: 1 }, "held"),
    IllegalTransition,
  )
  assert.equal(canMove("delivered", "refunded"), false)
})

test("the chain decides how a payment ends", () => {
  assert.equal(statusForChain("taking_longer", "reclaimed"), "reclaimed")
  // delivered, then the release never landed and the deadline brought the money back: the person keeps both
  assert.equal(statusForChain("delivered", "reclaimed"), "delivered_after_refund")
  assert.equal(statusForChain("signing", "held"), "held")
  assert.equal(isSettling("delivered", "held"), true)
  assert.equal(isSettling("delivered", "released"), false)
})
