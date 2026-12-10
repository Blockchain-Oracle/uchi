/** Paybeta's answers as its sandbox gave them on 10 Dec 2026, read the way the worker reads them. */
import assert from "node:assert/strict"
import { test } from "node:test"
import { paybetaNameCheckOf, paybetaPurchaseOutcome, paybetaQueryOutcome } from "./answers.ts"

const delivered = {
  reference: "202612102301U0abc",
  biller: "Ikeja Electricity - IKEDC",
  customerId: "1111111111111",
  amount: 1100,
  token: "3193-6233-0096-7827-3805",
  unit: "45.2",
  transactionId: "API-TEST-1",
}

test("a successful purchase is delivered, with our reference, the meter, the naira and the token", () => {
  const o = paybetaPurchaseOutcome({
    status: 200,
    body: { status: "successful", message: "Transaction successful", data: delivered },
  })
  assert.equal(o.kind, "delivered")
  if (o.kind !== "delivered") return
  assert.equal(o.delivery.requestId, delivered.reference)
  assert.equal(o.delivery.uniqueElement, "1111111111111")
  assert.equal(o.delivery.grossKobo, 110_000n)
  assert.equal(o.delivery.secrets.token, delivered.token)
})

test("airtime carries no token: '0' is no secret", () => {
  const o = paybetaPurchaseOutcome({
    status: 200,
    body: {
      status: "successful",
      data: {
        ...delivered,
        biller: "MTN Airtime",
        customerId: "08011111111",
        amount: 60,
        token: "0",
      },
    },
  })
  assert.equal(o.kind, "delivered")
  if (o.kind === "delivered") assert.equal(o.delivery.secrets.token, undefined)
})

test("refusals before buying, and answers that say nothing", () => {
  const kind = (status: number, body: unknown) => paybetaPurchaseOutcome({ status, body }).kind
  // the same meter and amount within 5 minutes: nothing new was bought
  assert.equal(
    kind(409, {
      status: "failed",
      message: "Duplicate transaction. An identical purchase was made in the last 5 minutes.",
    }),
    "duplicate",
  )
  assert.equal(
    kind(422, { status: "failed", message: "The amount field must be at least 1000." }),
    "failed",
  )
  assert.equal(kind(400, { status: "failed", message: "Transaction failed" }), "failed")
  assert.equal(kind(200, { status: "pending", message: "Transaction pending" }), "pending")
  // the sandbox's 'unexpected' meter, and its 504 one: ask again, never pay twice
  assert.equal(
    kind(200, { message: "Unexpected response from the biller. Requery this transaction" }),
    "no_answer",
  )
  assert.equal(kind(504, null), "no_answer")
  assert.equal(paybetaPurchaseOutcome(null).kind, "no_answer")
})

test("the status check: 00 delivered, 01 pending, 02 failed, 99 not known", () => {
  const q = (code: string, data: unknown = delivered) =>
    paybetaQueryOutcome({ status: 200, body: { status: "successful", code, data } }).kind
  assert.equal(q("00"), "delivered")
  assert.equal(q("01"), "pending")
  assert.equal(q("02"), "failed")
  assert.equal(q("99", null), "unknown_id")
  assert.equal(paybetaQueryOutcome({ status: 502, body: null }).kind, "no_answer")
})

test("the meter check: a holder, a wrong number, and Paybeta itself failing", () => {
  const found = paybetaNameCheckOf({
    status: 200,
    body: {
      status: "successful",
      data: { customerName: "TESTMETER1", customerAddress: "ABULE-EGBA", minimumAmount: 1000 },
    },
  })
  assert.equal(found.kind, "found")
  if (found.kind === "found") assert.equal(found.minimumKobo, 100_000n)
  assert.equal(paybetaNameCheckOf({ status: 422, body: { status: "failed" } }).kind, "not_found")
  assert.equal(paybetaNameCheckOf({ status: 503, body: null }).kind, "provider-down")
  assert.equal(paybetaNameCheckOf(null).kind, "unavailable")
})
