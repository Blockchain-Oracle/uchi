import assert from "node:assert/strict"
import { test } from "node:test"
import { MINUTE, SECOND } from "@uchi/config"
import {
  type Delivery,
  decideAfterPay,
  decideAfterRequery,
  decideOnPickup,
  deliveryMismatches,
  type Expected,
  type ProviderOutcome,
  vtpassRequestId,
} from "./fulfilment.ts"

const now = Date.UTC(2026, 11, 9, 12, 0)
const early = { now, deliverBy: now + 30 * MINUTE, requeries: 0, random: 0.5 }
const late = { now, deliverBy: now + 90 * SECOND, requeries: 3, random: 0.5 }

const expected: Expected = {
  requestId: "202612091300Uabc",
  productName: "Ikeja Electric Payment - IKEDC",
  number: "1111111111111",
  grossKobo: 50_000n,
  quantity: 1,
  secret: "token",
}
const delivery: Delivery = {
  requestId: expected.requestId,
  productName: "Ikeja Electric Payment - IKEDC",
  uniqueElement: "1111111111111",
  grossKobo: 50_000n,
  quantity: 1,
  reference: "17968",
  secrets: { token: "26362054405982757802" },
}

test("a crash after dispatch never sends again, under any id", () => {
  assert.deepEqual(decideOnPickup("prepared", early), { do: "dispatch" })
  assert.equal(decideOnPickup("dispatching", early).do, "requery")
  assert.equal(decideOnPickup("answered", early).do, "requery")
  // prepared but too close to the deadline: never sent
  assert.equal(decideOnPickup("prepared", late).do, "wait_for_deadline")
})

test("015 proves nothing unless our own dispatch was refused as a duplicate", () => {
  const unknown: ProviderOutcome = { kind: "unknown_id" }
  assert.equal(decideAfterRequery(unknown, expected, early, false).do, "requery")
  assert.equal(decideAfterRequery(unknown, expected, early, true).do, "new_attempt")
  // confirmed non-execution, but too late to vend again
  assert.equal(decideAfterRequery(unknown, expected, late, true).do, "wait_for_deadline")
  // timeouts and no answers only ever requery
  for (const kind of ["no_answer", "pending"] as const) {
    assert.equal(decideAfterPay({ kind }, expected, early).do, "requery")
  }
  // a 019 to our own pay is confirmed by requery before anything else
  assert.equal(decideAfterPay({ kind: "duplicate" }, expected, early).do, "requery")
  // the sandbox kept answering 019 on requery after our 019 (Showmax, 9 Dec): that confirms it too
  assert.equal(decideAfterRequery({ kind: "duplicate" }, expected, early, true).do, "new_attempt")
  assert.equal(decideAfterRequery({ kind: "duplicate" }, expected, early, false).do, "requery")
})

test("definite failures refund; deliveries release only when they match", () => {
  assert.deepEqual(
    decideAfterPay({ kind: "failed", code: "016", reason: "biller_failed" }, expected, early),
    { do: "refund", reason: "BillerFailed" },
  )
  assert.deepEqual(decideAfterPay({ kind: "delivered", delivery }, expected, early), {
    do: "release",
  })
  const noToken = { ...delivery, secrets: {} }
  assert.deepEqual(
    decideAfterRequery({ kind: "delivered", delivery: noToken }, expected, early, false),
    {
      do: "hold_unresolved",
      mismatches: ["token"],
    },
  )
})

test("the delivery match checks id, product, number, gross naira and PIN count", () => {
  assert.deepEqual(deliveryMismatches(expected, delivery), [])
  assert.deepEqual(deliveryMismatches(expected, { ...delivery, uniqueElement: "2222222222222" }), [
    "number",
  ])
  // total_amount after commission (₦495) is not the gross naira
  assert.deepEqual(deliveryMismatches(expected, { ...delivery, grossKobo: 49_500n }), ["amount"])
  assert.deepEqual(
    deliveryMismatches(expected, { ...delivery, productName: "Eko Electric Payment" }),
    ["product"],
  )
  const waec: Expected = {
    ...expected,
    number: "",
    grossKobo: 700_000n,
    quantity: 2,
    secret: "cards",
  }
  const oneCard: Delivery = {
    ...delivery,
    uniqueElement: null,
    productName: null,
    grossKobo: 700_000n,
    quantity: 2,
    secrets: { cards: [{ serial: "WRN1", pin: "1234" }] },
  }
  assert.deepEqual(deliveryMismatches(waec, oneCard), ["cards"])
})

test("request ids start with Lagos time", () => {
  // 23:30 UTC is 00:30 the next day in Lagos
  const id = vtpassRequestId(new Date(Date.UTC(2026, 11, 9, 23, 30)), "U", "abcdefghijk")
  assert.equal(id, "202612100030Uabcdefghijk")
})

test("085 across Lagos midnight asks about the saved id before trying a fresh one", () => {
  const step = decideAfterPay({ kind: "id_refused" }, expected, early)
  assert.equal(step.do, "requery")
  // the requery says VTpass never made it: only then a fresh id
  assert.equal(decideAfterRequery({ kind: "unknown_id" }, expected, early, true).do, "new_attempt")
  // or it was made after all: no second purchase
  assert.equal(
    decideAfterRequery(
      { kind: "failed", code: "016", reason: "biller_failed" },
      expected,
      early,
      true,
    ).do,
    "refund",
  )
})
