import assert from "node:assert/strict"
import { test } from "node:test"
import {
  canonicalSnapshot,
  checkInvoice,
  daysOverdue,
  dueAtOf,
  dueDateOf,
  type InvoiceForm,
  invoiceState,
  invoiceTotal,
  parseSnapshot,
  reminderPlan,
  snapshotAddsUp,
} from "./invoice.ts"
import { parseUsd } from "./money.ts"

const form = (over: Partial<InvoiceForm> = {}): InvoiceForm => ({
  from: { name: "Bisi Adeyemi" },
  client: { name: "Northwind GmbH", email: "jonas@northwind.de" },
  lines: [
    { description: "Logo", quantity: 1, unitPrice: parseUsd("0.10") ?? 0n },
    { description: "Icons", quantity: 1, unitPrice: parseUsd("0.20") ?? 0n },
  ],
  due: { kind: "14", date: "" },
  reminders: true,
  ...over,
})

test("the total is bigint maths: $0.10 + $0.20 is exactly $0.30", () => {
  assert.equal(invoiceTotal(form().lines), 300_000n)
})

test("a good form has no errors; each bad field has its own", () => {
  assert.deepEqual(checkInvoice(form(), "2026-12-10"), [])
  const bad = checkInvoice(
    form({
      client: { name: "", email: "nope" },
      lines: [{ description: "", quantity: 0, unitPrice: 0n }],
    }),
    "2026-12-10",
  )
  const fields = bad.map((e) => `${e.field}:${e.code}`)
  assert.ok(fields.includes("client.name:required"))
  assert.ok(fields.includes("client.email:email"))
  assert.ok(fields.includes("lines:invoice-no-lines"))
  assert.ok(fields.includes("lines.0.description:required"))
  assert.ok(fields.includes("lines.0.quantity:quantity"))
  assert.ok(fields.includes("lines.0.unitPrice:price"))
})

test("the range is $0.01 to $10,000; reminders need an email", () => {
  const big = checkInvoice(
    form({ lines: [{ description: "x", quantity: 2, unitPrice: parseUsd("5000.01") ?? 0n }] }),
    "2026-12-10",
  )
  assert.ok(big.some((e) => e.code === "invoice-amount-range"))
  const noEmail = checkInvoice(form({ client: { name: "Jonas" } }), "2026-12-10")
  assert.ok(noEmail.some((e) => e.code === "invoice-no-email"))
})

test("due dates count from today in Lagos; dueAt is 23:59:59 Lagos", () => {
  assert.equal(dueDateOf({ kind: "14", date: "" }, "2026-12-10"), "2026-12-24")
  assert.equal(dueDateOf({ kind: "receipt", date: "" }, "2026-12-10"), "2026-12-10")
  // the test network's overdue control: up to INVOICE_TEST_PAST_DAYS back, never further
  assert.equal(dueDateOf({ kind: "date", date: "2026-12-09" }, "2026-12-10"), "2026-12-09")
  assert.equal(dueDateOf({ kind: "date", date: "2026-11-10" }, "2026-12-10"), "2026-11-10")
  assert.equal(dueDateOf({ kind: "date", date: "2026-11-09" }, "2026-12-10"), null)
  assert.equal(new Date(dueAtOf("2026-12-24") * 1000).toISOString(), "2026-12-24T22:59:59.000Z")
})

test("overdue counts calendar days in Lagos", () => {
  const dueAt = new Date(dueAtOf("2026-12-05") * 1000)
  assert.equal(daysOverdue(dueAt, Date.parse("2026-12-05T20:00:00Z")), 0)
  assert.equal(daysOverdue(dueAt, Date.parse("2026-12-05T23:30:00Z")), 1)
  assert.equal(daysOverdue(dueAt, Date.parse("2026-12-10T17:25:00Z")), 5)
})

test("reminders: 21, 24, 27 and 31 Dec at 09:00 Lagos for a 24 Dec due date; only after sending", () => {
  const sent = Date.parse("2026-12-10T13:00:00Z")
  const plan = reminderPlan(sent, "2026-12-24", "14").map((t) => new Date(t).toISOString())
  assert.deepEqual(plan, [
    "2026-12-21T08:00:00.000Z",
    "2026-12-24T08:00:00.000Z",
    "2026-12-27T08:00:00.000Z",
    "2026-12-31T08:00:00.000Z",
  ])
  const receipt = reminderPlan(sent, "2026-12-10", "receipt").map((t) => new Date(t).toISOString())
  assert.deepEqual(receipt, ["2026-12-13T08:00:00.000Z", "2026-12-17T08:00:00.000Z"])
  // due in 2 days: the "3 days before" reminder is already past
  assert.equal(reminderPlan(sent, "2026-12-12", "date").length, 3)
})

test("the snapshot is one canonical string; any change is detected", () => {
  const text = canonicalSnapshot({
    number: 7,
    issuer: "0x9A00000000000000000000000000000000000041",
    form: form({ note: " Thanks! " }),
    issued: "2026-12-10",
    due: "2026-12-24",
  })
  const s = parseSnapshot(text)
  assert.ok(s)
  assert.equal(s?.number, "0007")
  assert.equal(s?.note, "Thanks!")
  assert.equal(s?.issuer, "0x9a00000000000000000000000000000000000041")
  assert.ok(s && snapshotAddsUp(s))
  assert.ok(!text.includes("jonas@northwind.de"))
  // reordered keys are not the canonical form
  assert.equal(
    parseSnapshot(JSON.stringify({ ...JSON.parse(text), v: 1 }).replace('"v":1,', "")),
    null,
  )
  const tampered = JSON.parse(text)
  tampered.total = "999"
  assert.equal(snapshotAddsUp(tampered), false)
})

test("state: overdue past the due date, paying while leased, still payable", () => {
  const now = Date.parse("2026-12-27T10:00:00Z")
  const dueAt = new Date(dueAtOf("2026-12-24") * 1000)
  assert.equal(invoiceState({ status: "open", dueAt, leaseUntil: null }, now), "overdue")
  assert.equal(
    invoiceState({ status: "open", dueAt, leaseUntil: new Date(now + 60_000) }, now),
    "paying",
  )
  assert.equal(invoiceState({ status: "paid", dueAt, leaseUntil: null }, now), "paid")
})
