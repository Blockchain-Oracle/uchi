import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { test } from "node:test"
import { messages } from "@uchi/i18n"
import { CONDITIONS, can, type PayFacts, type SendFacts } from "./graph.ts"

test("every condition has its words, and its fix has a label", () => {
  for (const [id, c] of Object.entries(CONDITIONS)) {
    assert.ok(`condition.${id}` in messages, `no copy for condition.${id}`)
    if (c.fix) assert.ok(`condition.${id}.fix` in messages, `no fix label for ${id}`)
    if ("alt" in c && c.alt) assert.ok(`condition.${id}.alt` in messages, `no alt label for ${id}`)
  }
})

// The capability graph is a private note outside Git. Its condition ids are copied into a
// tracked fixture, so a clean checkout checks the code against them; where the graph is
// present, the copy must match it.
const graph = new URL("../../../context/product-fidelity/capability-graph.yaml", import.meta.url)
const graphConditions: string[] = JSON.parse(
  readFileSync(new URL("./fixtures/graph-conditions.json", import.meta.url), "utf8"),
)

test("every condition is in the capability graph", () => {
  for (const id of Object.keys(CONDITIONS)) {
    assert.ok(graphConditions.includes(id), `${id} missing from the capability graph`)
  }
})

test("the tracked copy of the graph's conditions matches the graph", {
  skip: !existsSync(graph) && "the capability graph is not in this checkout",
}, () => {
  const section = readFileSync(graph, "utf8")
    .split(/^conditions:.*$/m)[1]
    ?.split(/^\S/m)[0]
  const ids = [...(section ?? "").matchAll(/^ {2}([a-z0-9-]+):/gm)].map((m) => m[1])
  assert.deepEqual(
    [...graphConditions].sort(),
    ids.sort(),
    "copy the graph's condition ids into src/fixtures/graph-conditions.json",
  )
})

const member: PayFacts = {
  actor: "member",
  paused: false,
  quoteExpired: false,
  starter: "confirmed",
  balance: 400_000n,
  usd: 340_000n,
  heldNow: 0n,
  maxHeldUsd: 200_000_000n,
  inFlight: null,
  liveOperation: false,
  sponsoredToday: 0,
  sponsoredTodayAll: 0,
  maxSponsoredPerAccount: 30,
  maxSponsoredAll: 2_000,
}

test("pay: the first block wins, in the order a person fixes them", () => {
  assert.deepEqual(can({ action: "pay_face_id", facts: member }), { ok: true })
  assert.equal(can({ action: "pay_face_id", facts: { ...member, balance: 1n } }).ok, false)
  const paused = can({ action: "pay_face_id", facts: { ...member, paused: true, balance: 1n } })
  assert.equal(!paused.ok && paused.id, "paused")
  const visitor = can({
    action: "pay_face_id",
    facts: { ...member, actor: "visitor", balance: 0n },
  })
  assert.deepEqual(visitor, { ok: true, note: { id: "no-account", values: {} } })
  const tab = can({ action: "pay_face_id", facts: { ...member, liveOperation: true } })
  assert.equal(!tab.ok && tab.id, "another-tab")
})

test("reclaim only once the deadline has passed and the money is still held", () => {
  assert.equal(
    can({ action: "reclaim", facts: { chainHeld: true, now: 10, deliverBy: 10 } }).ok,
    true,
  )
  assert.equal(
    can({ action: "reclaim", facts: { chainHeld: true, now: 9, deliverBy: 10 } }).ok,
    false,
  )
  assert.equal(
    can({ action: "reclaim", facts: { chainHeld: false, now: 11, deliverBy: 10 } }).ok,
    false,
  )
})

test("Pay is refused up front while the paymaster's deposit is under its floor", () => {
  const facts = {
    actor: "member" as const,
    paused: false,
    quoteExpired: false,
    starter: "confirmed" as const,
    balance: 1_000_000n,
    usd: 100_000n,
    heldNow: 0n,
    maxHeldUsd: 10_000_000n,
    inFlight: null,
    liveOperation: false,
    sponsoredToday: 0,
    sponsoredTodayAll: 0,
    maxSponsoredPerAccount: 10,
    maxSponsoredAll: 100,
  }
  const low = can({ action: "pay_face_id", facts: { ...facts, sponsorLow: true } })
  assert.equal(!low.ok && low.id, "sponsor-low")
  assert.equal(can({ action: "pay_face_id", facts }).ok, true)
})

test("send: own address and dead ends first, then a payment on its way, then the balance", () => {
  const base: SendFacts = {
    balance: 300_000n,
    usd: 300_000n,
    toSelf: false,
    toStuck: false,
    paymentLive: null,
    liveOperation: false,
    starter: "confirmed",
    sponsoredToday: 0,
    sponsoredTodayAll: 0,
    maxSponsoredPerAccount: 20,
    maxSponsoredAll: 2_000,
    sponsorLow: false,
  }
  const blockedBy = (f: Partial<SendFacts>) => {
    const v = can({ action: "send_out", facts: { ...base, ...f } })
    return v.ok ? null : { id: v.id, values: v.values }
  }
  assert.equal(blockedBy({}), null)
  // while Aevum makes no blocks nothing is started (10 Dec 23:04): it could only wait and block the account
  assert.equal(blockedBy({ chainStopped: true, toSelf: true })?.id, "send-address-self")
  assert.equal(blockedBy({ chainStopped: true })?.id, "aevum-stopped")
  assert.equal(blockedBy({ toSelf: true, toStuck: true })?.id, "send-address-self")
  assert.equal(blockedBy({ toStuck: true })?.id, "send-address-stuck")
  const paying = blockedBy({ paymentLive: { id: "pa_1", last4: "1234" }, liveOperation: true })
  assert.equal(paying?.id, "payment-in-flight")
  assert.equal(paying?.values.last4, "1234")
  assert.equal(blockedBy({ liveOperation: true })?.id, "another-tab")
  const short = blockedBy({ usd: 300_001n })
  assert.equal(short?.id, "not-enough-dollars")
  assert.equal(short?.values.total, "$0.30")
})
