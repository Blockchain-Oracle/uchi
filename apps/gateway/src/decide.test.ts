/**
 * The gateway's decision on a real Postgres with the app's migrations and a stand-in chain (acceptance/S03.md C14,
 * C15): a card Uchi didn't make is declined without a hold; a repeated request shares its first decision, with one
 * send and one row; a request whose time ran out declines as late and keeps the sent hold for the worker to return.
 * Needs TEST_DATABASE_URL (a server where it may create `uchi_gateway_test`); skipped without it.
 */
import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { after, before, test } from "node:test"
import { CARD_DECIDE_MS } from "@uchi/config"
import { ISSUER_RESULT } from "@uchi/core"
import { account, card, makeDb, purchase } from "@uchi/db"
import { MIGRATIONS_FOLDER, migrateApp } from "@uchi/db/migrate"
import { eq } from "drizzle-orm"
import type { PublicClient } from "viem"
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts"
import { type ApprovalRequest, decide, type Gateway } from "./decide.ts"
import type { Relayers } from "./relayers.ts"

const server = process.env.TEST_DATABASE_URL
const hex = (n: number) => `0x${randomBytes(n).toString("hex")}` as const
// a throwaway master for this process only: the card key signs, nothing is sent anywhere
process.env.CARD_KEY_MASTER = hex(32)

let close: () => Promise<void> = async () => undefined
let g: Gateway
const counts = { sends: 0, taken: 0 }
const CARD_TOKEN = `lithic-card-${randomBytes(4).toString("hex")}`

before(async () => {
  if (!server) return
  const admin = makeDb(server, { max: 1 })
  const exists = await admin.sql`select 1 from pg_database where datname = 'uchi_gateway_test'`
  if (exists.length === 0) await admin.sql.unsafe("create database uchi_gateway_test")
  await admin.sql.end()
  const url = new URL(server)
  url.pathname = "/uchi_gateway_test"
  await migrateApp(url.toString(), MIGRATIONS_FOLDER)
  const { db, sql } = makeDb(url.toString(), { max: 2 })
  close = () => sql.end()

  const [a] = await db
    .insert(account)
    .values({ address: privateKeyToAccount(generatePrivateKey()).address, recipientSalt: hex(16) })
    .returning({ id: account.id })
  const now = Date.now()
  await db.insert(card).values({
    id: `card_${randomBytes(6).toString("hex")}`,
    accountId: a?.id ?? "",
    state: "ready",
    name: "Test",
    allowanceId: hex(32),
    cardKey: privateKeyToAccount(generatePrivateKey()).address,
    capPerPeriod: 5_000_000n,
    maxPerSpend: 2_000_000n,
    period: 604_800,
    startsAt: new Date(now - 60_000),
    endsAt: new Date(now + 30 * 86_400_000),
    shopKinds: 0b11111,
    issuerToken: CARD_TOKEN,
  })

  // the chain stand-in: the simulation passes, a send is counted, no receipt ever comes (Aevum is late)
  const client = {
    call: async () => ({ data: "0x" }),
    sendRawTransaction: async () => {
      counts.sends += 1
      return hex(32)
    },
    getTransactionReceipt: async () => null,
  } as unknown as PublicClient
  const lane = {
    name: "card-relayer-test",
    account: privateKeyToAccount(generatePrivateKey()),
    nonce: 0,
    nonceKnown: true,
    busy: false,
    stuck: false,
  }
  const relayers = {
    take: () => {
      counts.taken += 1
      return lane
    },
    untouched: () => undefined,
    resync: async () => true,
    watch: () => undefined,
  } as unknown as Relayers
  g = { db, client, relayers, clockOffsetS: () => 0, sandbox: true }
})

after(() => close())

const request = (token: string, cardToken = CARD_TOKEN): ApprovalRequest => ({
  token,
  status: "AUTHORIZATION",
  amount: 25,
  card: { token: cardToken },
  merchant: { mcc: "5411", descriptor: "UCHI GROCER" },
})
const rowsFor = (token: string) =>
  g.db.select().from(purchase).where(eq(purchase.issuerToken, token))

test("a card Uchi didn't make is declined without a hold", { skip: !server }, async () => {
  const before = { ...counts }
  const token = `t-${randomBytes(4).toString("hex")}`
  const o = await decide(g, request(token, "someone-elses-card"), performance.now())
  assert.equal(o.answer.result, ISSUER_RESULT["not-ours"])
  assert.equal((await rowsFor(token)).length, 0)
  assert.deepEqual(counts, before)
})

test("Aevum late: declined, the sent hold kept; a repeat shares it (one send, one row)", {
  skip: !server,
}, async () => {
  const token = `t-${randomBytes(4).toString("hex")}`
  const sendsBefore = counts.sends
  // the deadline has already passed when the hold is sent
  const arrived = performance.now() - CARD_DECIDE_MS
  const [a, b] = await Promise.all([
    decide(g, request(token), arrived),
    decide(g, request(token), arrived),
  ])
  assert.deepEqual(a, b)
  assert.equal(a.answer.result, ISSUER_RESULT["aevum-late"])
  assert.equal(counts.sends - sendsBefore, 1)
  const rows = await rowsFor(token)
  assert.equal(rows.length, 1)
  assert.equal(rows[0]?.status, "declined")
  assert.equal(rows[0]?.declineReason, "aevum-late")
  // the worker finds the hold by this hash and sends it back if it lands
  assert.match(rows[0]?.holdTx ?? "", /^0x[0-9a-f]{64}$/)
})

test("a repeat seen by another process reads the saved answer and sends nothing", {
  skip: !server,
}, async () => {
  const token = `t-${randomBytes(4).toString("hex")}`
  const [c] = await g.db.select().from(card).where(eq(card.issuerToken, CARD_TOKEN))
  await g.db.insert(purchase).values({
    id: `pu_${randomBytes(6).toString("hex")}`,
    cardId: c?.id ?? "",
    accountId: c?.accountId ?? "",
    issuerToken: token,
    holdId: hex(32),
    shop: "UCHI GROCER",
    mcc: "5411",
    shopKind: 1,
    asked: 250_000n,
    held: 250_000n,
    expiresAt: new Date(Date.now() + 3_600_000),
    status: "held",
    answer: "APPROVED",
  })
  const before = { ...counts }
  const o = await decide(g, request(token), performance.now())
  assert.equal(o.answer.result, "APPROVED")
  assert.equal(o.why, "repeat")
  assert.deepEqual(counts, before)
  assert.equal((await rowsFor(token)).length, 1)
})
