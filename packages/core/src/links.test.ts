import assert from "node:assert/strict"
import { test } from "node:test"
import { type LinkFacts, linkState, maskName, mayChange, mayLease, sameName } from "./links.ts"

const now = 1_000_000
const open: LinkFacts = { status: "open", expiresAt: now + 1000, leaseUntil: null, payment: null }

test("a link is open, being paid while its lease lives, then open again", () => {
  assert.equal(linkState(open, now), "open")
  const leased = { ...open, leaseUntil: now + 10, payment: { status: "signing" as const } }
  assert.equal(linkState(leased, now), "being_paid")
  assert.equal(linkState(leased, now + 11), "open")
})

test("money on chain makes it paid, even past the lease or after it expired", () => {
  const held = { ...open, leaseUntil: now - 1, payment: { status: "held" as const } }
  assert.equal(linkState(held, now), "paid")
  assert.equal(linkState({ ...held, expiresAt: now - 5 }, now), "paid")
  assert.equal(linkState({ ...held, payment: { status: "delivered" } }, now), "paid")
  assert.equal(linkState({ ...held, payment: { status: "refunding" } }, now), "paid")
})

test("refunded and reclaimed reopen the link; an expired one stays expired", () => {
  const refunded = { ...open, payment: { status: "refunded" as const } }
  assert.equal(linkState(refunded, now), "refunded")
  assert.equal(linkState({ ...open, payment: { status: "reclaimed" } }, now), "refunded")
  assert.equal(linkState({ ...refunded, expiresAt: now }, now), "expired")
  // the refunded payer's lease still runs: it no longer reads as someone paying
  assert.equal(linkState({ ...refunded, leaseUntil: now + 60_000 }, now), "refunded")
  assert.equal(linkState({ ...open, payment: { status: "not_funded" } }, now), "open")
})

test("cancelled and replaced win over everything but are never reached while paid (mayChange)", () => {
  assert.equal(linkState({ ...open, status: "cancelled" }, now), "cancelled")
  assert.equal(linkState({ ...open, status: "replaced" }, now), "replaced")
  assert.equal(mayChange("being_paid"), false)
  assert.equal(mayChange("paid"), false)
  assert.equal(mayChange("open"), true)
})

test("one payer at a time: only the lease's holder may come back to it", () => {
  assert.equal(mayLease("open", false), true)
  assert.equal(mayLease("being_paid", false), false)
  assert.equal(mayLease("being_paid", true), true)
  assert.equal(mayLease("paid", true), false)
  assert.equal(mayLease("expired", true), false)
  assert.equal(mayLease("refunded", false), true)
})

test("public pages show the first name and initials", () => {
  assert.equal(maskName("ADEBAYO FOLASADE"), "ADEBAYO F.")
  assert.equal(maskName("MRS ADEBAYO FOLASADE O"), "MRS ADEBAYO F. O.")
  assert.equal(maskName("Testmeter1"), "Testmeter1")
  assert.equal(maskName(null), null)
})

test("a name checked again matches through case, spacing and dots, never across people", () => {
  assert.equal(sameName("TESTMETER1", "Testmeter1"), true)
  assert.equal(sameName("ADA  OKAFOR.", "Ada Okafor"), true)
  assert.equal(sameName(" Adébáyọ Folasade ", "ADEBAYO FOLASADE"), true)
  assert.equal(sameName("ADA OKAFOR", "ADA OKONKWO"), false)
  assert.equal(sameName("TESTMETER1", "TESTMETER2"), false)
  assert.equal(sameName(null, "Testmeter1"), false)
  assert.equal(sameName("Testmeter1", ""), false)
})
