// The outcome mapping against VTpass sandbox answers recorded on 9 Dec 2026 (fixtures/), and the codes of
// research/providers.md §1.9 that the sandbox can't be made to produce on demand.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { deliveryMismatches } from "@uchi/core"
import type { Answer } from "./client.ts"
import { outcomeOf } from "./outcome.ts"
import { nameCheckOf } from "./verify.ts"

const fixture = (name: string): Answer => ({
  status: 200,
  body: JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), "utf8")),
})
const code = (c: string): Answer => ({ status: 200, body: { code: c, response_description: "x" } })

test("recorded purchases map to their outcomes, with secrets cleaned", () => {
  assert.deepEqual(outcomeOf(fixture("pay-airtime-fail"), "pay"), {
    kind: "failed",
    code: "016",
    reason: "biller_failed",
  })
  const prepaid = outcomeOf(fixture("pay-electricity-prepaid"), "pay")
  assert.equal(prepaid.kind, "delivered")
  if (prepaid.kind !== "delivered") return
  assert.equal(prepaid.delivery.secrets.token, "35419981304203731832")
  assert.equal(prepaid.delivery.grossKobo, 50_000n)
  assert.deepEqual(
    deliveryMismatches(
      {
        requestId: prepaid.delivery.requestId,
        productName: "PHED - Port Harcourt Electric",
        number: "1111111111111",
        grossKobo: 50_000n,
        quantity: 1,
        secret: "token",
      },
      prepaid.delivery,
    ),
    [],
  )
  // on requery the token is also in extras, and still read once
  const again = outcomeOf(fixture("requery-electricity-prepaid"), "requery")
  assert.equal(again.kind === "delivered" && again.delivery.secrets.token, "35419981304203731832")

  const waec = outcomeOf(fixture("pay-waec"), "pay")
  assert.equal(waec.kind === "delivered" && (waec.delivery.secrets.cards?.length ?? 0) >= 2, true)
  assert.equal(waec.kind === "delivered" && waec.delivery.secrets.voucher, undefined)
  const jamb = outcomeOf(fixture("pay-jamb"), "pay")
  assert.deepEqual(jamb.kind === "delivered" && jamb.delivery.secrets, { pin: "3678251321392432" })
  const showmax = outcomeOf(fixture("pay-showmax"), "pay")
  // VTpass's sandbox voucher (worth nothing); the scan reads the field name "secrets" as a key
  assert.equal(showmax.kind === "delivered" && showmax.delivery.secrets.voucher, "SHMVHXQ9L3RXGPU") // gitleaks:allow
  const postpaid = outcomeOf(fixture("pay-electricity-postpaid"), "pay")
  assert.deepEqual(postpaid.kind === "delivered" && postpaid.delivery.secrets, {})
})

test("codes: definite on pay, cautious on requery, unknown when unclear", () => {
  assert.equal(outcomeOf(code("099"), "pay").kind, "pending")
  assert.equal(outcomeOf(code("019"), "pay").kind, "duplicate")
  assert.equal(outcomeOf(code("015"), "requery").kind, "unknown_id")
  assert.equal(outcomeOf(code("018"), "pay").kind, "float_empty")
  assert.equal(outcomeOf(code("085"), "pay").kind, "id_refused")
  assert.equal(outcomeOf(code("085"), "requery").kind, "no_answer")
  assert.equal(outcomeOf(code("013"), "pay").kind, "failed")
  // a validation code on requery describes the requery, not the purchase
  assert.equal(outcomeOf(code("011"), "requery").kind, "no_answer")
  assert.equal(outcomeOf(code("014"), "pay").kind, "no_answer")
  assert.equal(outcomeOf(code("083"), "pay").kind, "no_answer")
  assert.equal(outcomeOf(null, "pay").kind, "no_answer")
  assert.equal(outcomeOf({ status: 502, body: null }, "pay").kind, "no_answer")
})

test("name checks: found, not found, and couldn't check", () => {
  const prepaid = nameCheckOf(fixture("verify-ikeja-prepaid"))
  assert.equal(prepaid.kind === "found" && prepaid.name, "TESTMETER1")
  const postpaid = nameCheckOf(fixture("verify-ikeja-postpaid"))
  assert.equal(postpaid.kind === "found" && postpaid.minimumKobo, 50_000n)
  assert.equal(postpaid.kind === "found" && postpaid.owesKobo, 200_000n)
  assert.equal(nameCheckOf(fixture("verify-ikeja-wrong")).kind, "not_found")
  const tv = nameCheckOf(fixture("verify-dstv"))
  assert.equal(tv.kind === "found" && tv.status, "ACTIVE")
  assert.equal(tv.kind === "found" && tv.renewalKobo, null)
  assert.equal(nameCheckOf(code("030")).kind, "unavailable")
  assert.equal(nameCheckOf(null).kind, "unavailable")
})
