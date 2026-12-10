#!/usr/bin/env tsx
// Walks every path of Uchi's contracts once on Aevum testnet, with real keys and QDay's bundler, and keeps each
// step's transaction in deploy/walk-44005.json (a re-run skips what is done).
//   pnpm --filter @uchi/contracts walk
// The steps that move money need test dollars on the deployer; without them the walk stops before the first one.
import { randomBytes } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  AEVUM_CHAIN_ID,
  AEVUM_CONTRACTS,
  SHOP_KINDS,
  TEST_NUMBERS,
  UCHI_ADDRESSES,
  UCHI_CONTRACTS,
} from "@uchi/config"
import {
  type Address,
  concat,
  domainSeparator,
  encodeAbiParameters,
  formatEther,
  type Hex,
  hashStruct,
  keccak256,
  parseAbi,
  parseEther,
  stringToHex,
  type TransactionReceipt,
} from "viem"
import { privateKeyToAccount, sign } from "viem/accounts"
import {
  abiOf,
  type Call,
  client,
  now,
  send,
  sendRefused,
  sendValue,
  txLink,
  type Wallet,
  waitUntil,
  wallet,
} from "../lib/chain.ts"
import { keyOf, walkKeys } from "../lib/keys.ts"
import { erc7739Sign, passkeyOf } from "../lib/passkey.ts"
import { sendUserOp } from "../lib/userop.ts"

// ------------------------------------------------------------------ setup

const root = new URL("../..", import.meta.url).pathname
const stateFile = join(root, `deploy/walk-${AEVUM_CHAIN_ID}.json`)

const USD = 1_000_000n
const cents = (n: number) => (BigInt(n) * USD) / 100n
const zero32 = `0x${"00".repeat(32)}` as Hex
const random32 = () => `0x${randomBytes(32).toString("hex")}` as Hex

const C = {
  allowances: UCHI_CONTRACTS.allowances.address as Address,
  escrow: UCHI_CONTRACTS.billEscrow.address as Address,
  holds: UCHI_CONTRACTS.cardHolds.address as Address,
  factory: UCHI_CONTRACTS.accountFactory.address as Address,
  paymaster: UCHI_CONTRACTS.paymaster.address as Address,
  tusd8: AEVUM_CONTRACTS.tusd8 as Address,
}
const abi = {
  allowances: abiOf("Allowances"),
  escrow: abiOf("BillEscrow"),
  holds: abiOf("CardHolds"),
  factory: abiOf("BillAccountFactory"),
  tusd8: parseAbi([
    "function approve(address spender, uint256 value) returns (bool)",
    "function transfer(address to, uint256 value) returns (bool)",
    "function balanceOf(address account) view returns (uint256)",
  ]),
}

// bigint-safe state: { contracts, steps, data }
type Step = { check: string; what: string; tx?: Hex; userOp?: Hex; refusal?: string; note?: string }
type State = { contracts: typeof C; steps: Record<string, Step>; data: Record<string, unknown> }
const enc = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x), 2)
const dec = (s: string) =>
  JSON.parse(s, (_k, x) => (typeof x === "string" && /^\d+n$/.test(x) ? BigInt(x.slice(0, -1)) : x))

let state: State = { contracts: C, steps: {}, data: {} }
if (existsSync(stateFile)) {
  const saved = dec(readFileSync(stateFile, "utf8")) as State
  if (saved.contracts.allowances === C.allowances) state = saved
}
const save = () => writeFileSync(stateFile, `${enc(state)}\n`)

async function step(
  name: string,
  check: string,
  what: string,
  run: () => Promise<Omit<Step, "check" | "what">>,
) {
  const done = state.steps[name]
  if (done) {
    console.log(`· ${what} (earlier) ${done.tx ? txLink(done.tx) : ""}`)
    return
  }
  const result = await run()
  state.steps[name] = { check, what, ...result }
  save()
  console.log(
    `✓ ${what}${result.refusal ? ` → ${result.refusal}` : ""} ${result.tx ? txLink(result.tx) : ""}`,
  )
}

function remember<T>(key: string, make: () => T): T {
  if (!(key in state.data)) {
    state.data[key] = make()
    save()
  }
  return state.data[key] as T
}

const ok = (r: TransactionReceipt) => {
  if (r.status !== "success") throw new Error(`transaction reverted: ${txLink(r.transactionHash)}`)
  return { tx: r.transactionHash }
}
const refusalText = (e: { name: string; args: readonly unknown[] }) =>
  `${e.name}(${e.args.map((a) => (typeof a === "bigint" ? a.toString() : String(a))).join(", ")})`

// keys and wallets
const walk = walkKeys()
const passkey = passkeyOf(walk.passkey)
const payer = wallet(walk.payer)
const cardKey = privateKeyToAccount(walk.cardKey)
const w = {
  deployer: wallet(keyOf("deployer")),
  relayer: wallet(keyOf("relayer")),
  fulfiller: wallet(keyOf("fulfiller")),
  refunder: wallet(keyOf("refunder")),
  settler: wallet(keyOf("cardSettler")),
  cardRelayer: wallet(keyOf("cardRelayer1")),
}
const quoterKey = keyOf("quoter")
const keeperKey = keyOf("keeper")
const paymasterSignerKey = keyOf("paymasterSigner")

const read = <T>(
  address: Address,
  a: typeof abi.escrow,
  functionName: string,
  args: readonly unknown[] = [],
) => client.readContract({ address, abi: a, functionName, args }) as Promise<T>
const signHash = (hash: Hex, privateKey: Hex) => sign({ hash, privateKey, to: "hex" })

// ------------------------------------------------------------------ the people and the things they pay

// each set of contracts is walked by a new account (the factory is kept across redeploys, so the passkey alone would
// give the account an earlier walk already made); a re-run on the same contracts finds the same account
const accountSalt = BigInt(keccak256(stringToHex(`walk:${C.allowances.toLowerCase()}`)))
const account = (await read<Address>(C.factory, abi.factory, "getAddress", [
  passkey.qx,
  passkey.qy,
  accountSalt,
])) as Address
const personSalt = remember("personSalt", random32)
const recipient = (service: string, number: string) =>
  keccak256(
    encodeAbiParameters(
      [{ type: "string" }, { type: "string" }, { type: "bytes32" }],
      [service, number, personSalt],
    ),
  )
const meter = recipient("ikeja-electric-prepaid", TEST_NUMBERS.meterPrepaid)
const phone = recipient("mtn-airtime", TEST_NUMBERS.phoneSucceeds)
const unknownMeter = recipient("ikeja-electric-postpaid", TEST_NUMBERS.meterPostpaid)
const leaf = (h: Hex) => keccak256(keccak256(encodeAbiParameters([{ type: "bytes32" }], [h])))
const [la, lb] = [leaf(meter), leaf(phone)].sort()
const billsRoot = keccak256(concat([la as Hex, lb as Hex]))
const proofFor = (h: Hex) => (h === meter ? [leaf(phone)] : h === phone ? [leaf(meter)] : [])

const ALLOWANCE_TYPE =
  "Allowance(address account,address spender,address cardKey,uint128 capPerPeriod,uint128 maxPerSpend,uint128 lifetimeCap,uint32 period,uint48 start,uint48 end,bytes32 billsRoot,uint256 shopKinds,uint256 salt)"
const allowanceTypes = {
  Allowance: [
    { name: "account", type: "address" },
    { name: "spender", type: "address" },
    { name: "cardKey", type: "address" },
    { name: "capPerPeriod", type: "uint128" },
    { name: "maxPerSpend", type: "uint128" },
    { name: "lifetimeCap", type: "uint128" },
    { name: "period", type: "uint32" },
    { name: "start", type: "uint48" },
    { name: "end", type: "uint48" },
    { name: "billsRoot", type: "bytes32" },
    { name: "shopKinds", type: "uint256" },
    { name: "salt", type: "uint256" },
  ],
} as const
type Allowance = {
  account: Address
  spender: Address
  cardKey: Address
  capPerPeriod: bigint
  maxPerSpend: bigint
  lifetimeCap: bigint
  period: number
  start: number
  end: number
  billsRoot: Hex
  shopKinds: bigint
  salt: bigint
}
const NONE = "0x0000000000000000000000000000000000000000" as Address
const t0 = Number(await now())
const salt = () => BigInt(random32())
const kinds = (...k: number[]) => k.reduce((m, x) => m | (1n << BigInt(x)), 0n)

/** Bills and the card: at most $0.30 a time, $0.60 every 30 days, $5 in all. */
const allow1 = remember<Allowance>("allow1", () => ({
  account,
  spender: UCHI_ADDRESSES.keeper,
  cardKey: cardKey.address,
  capPerPeriod: cents(60),
  maxPerSpend: cents(30),
  lifetimeCap: cents(500),
  period: 30 * 86_400,
  start: t0 - 60,
  end: t0 + 90 * 86_400,
  billsRoot,
  shopKinds: kinds(SHOP_KINDS.subscriptions, SHOP_KINDS.groceries, SHOP_KINDS.foodAndDrink),
  salt: salt(),
}))
/** Bills only, granted with the passkey's signature and stopped by the spender. */
const allow2 = remember<Allowance>("allow2", () => ({
  ...allow1,
  cardKey: NONE,
  shopKinds: 0n,
  capPerPeriod: cents(20),
  maxPerSpend: cents(10),
  lifetimeCap: cents(100),
  period: 7 * 86_400,
  salt: salt(),
}))
/** Bills only, granted in the first operation and stopped by the account in the second. */
const allow3 = remember<Allowance>("allow3", () => ({
  ...allow2,
  capPerPeriod: cents(10),
  lifetimeCap: cents(50),
  period: 86_400,
  salt: salt(),
}))
const idOf = (a: Allowance) => read<Hex>(C.allowances, abi.allowances, "hashAllowance", [a])
const [id1, id2, id3] = await Promise.all([idOf(allow1), idOf(allow2), idOf(allow3)])

type Order = {
  payer: Address
  amount: bigint
  payBy: number
  deliverWindow: number
  recipientHash: Hex
  billHash: Hex
  linkId: Hex
  salt: bigint
}
async function order(
  key: string,
  payerAddress: Address,
  amount: bigint,
  deliverWindow: number,
  recipientHash = meter,
) {
  // A bill not yet paid gets fresh terms if its quote is about to end (a re-run after a pause).
  const saved = state.data[key] as Order | undefined
  if (saved && saved.payBy < Math.floor(Date.now() / 1000) + 300 && !state.data[`${key}:used`])
    delete state.data[key]
  const o = remember<Order>(key, () => ({
    payer: payerAddress,
    amount,
    payBy: Number(BigInt(Math.floor(Date.now() / 1000)) + 900n),
    deliverWindow,
    recipientHash,
    billHash: keccak256(stringToHex(`walk ${key}`)),
    linkId: zero32,
    salt: salt(),
  }))
  const id = await read<Hex>(C.escrow, abi.escrow, "hashOrder", [o])
  return { o, id, quote: await signHash(id, quoterKey) }
}

async function payBillCall(o: Order, id: Hex, quote: Hex, allowanceId: Hex): Promise<Call> {
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 300)
  const digest = await read<Hex>(C.allowances, abi.allowances, "hashPayBill", [
    allowanceId,
    id,
    o.amount,
    deadline,
  ])
  return {
    to: C.allowances,
    abi: abi.allowances,
    functionName: "payBillWithSig",
    args: [
      allowanceId,
      o,
      quote,
      proofFor(o.recipientHash),
      deadline,
      await signHash(digest, keeperKey),
    ],
  }
}

/** A card hold signed by the card key: `asked` is what the shop asked, `amount` what to hold (asked plus any margin). */
async function holdCall(
  holdId: Hex,
  amount: bigint,
  kind: number,
  expiresAt: number,
  asked = amount,
): Promise<Call> {
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 120)
  const digest = await read<Hex>(C.allowances, abi.allowances, "hashHold", [
    id1,
    holdId,
    asked,
    amount,
    kind,
    expiresAt,
    deadline,
  ])
  return {
    to: C.allowances,
    abi: abi.allowances,
    functionName: "holdWithSig",
    args: [
      id1,
      holdId,
      asked,
      amount,
      kind,
      expiresAt,
      deadline,
      await signHash(digest, walk.cardKey),
    ],
  }
}

/** Marks a bill's terms as paid, so a re-run keeps them. */
async function used<T>(key: string, p: Promise<T>): Promise<T> {
  const r = await p
  state.data[`${key}:used`] = true
  return r
}

const userOp = (calls: Call[], create = false) =>
  sendUserOp({
    sender: account,
    passkey,
    paymaster: C.paymaster,
    paymasterSignerKey,
    calls,
    ...(create
      ? {
          create: {
            factory: C.factory,
            abi: abi.factory,
            qx: passkey.qx,
            qy: passkey.qy,
            salt: accountSalt,
          },
        }
      : {}),
  })
const opStep = async (calls: Call[], create = false) => {
  const r = await userOp(calls, create)
  if (!r.success)
    throw new Error(`operation ${r.userOpHash} failed in ${txLink(r.transactionHash)}`)
  return {
    tx: r.transactionHash,
    userOp: r.userOpHash,
    note: `gas paid by the paymaster: ${formatEther(r.actualGasCost)} tQDAY`,
  }
}
const tusd = (fn: string, args: readonly unknown[]): Call => ({
  to: C.tusd8,
  abi: abi.tusd8,
  functionName: fn,
  args,
})
const call = (
  to: Address,
  a: typeof abi.escrow,
  functionName: string,
  args: readonly unknown[],
): Call => ({
  to,
  abi: a,
  functionName,
  args,
})
const refused = async (who: Wallet, c: Call, expected: string) => {
  const { receipt, error } = await sendRefused(who, c, expected)
  return { tx: receipt.transactionHash, refusal: refusalText(error) }
}

console.log(`Walking Uchi on Aevum: account ${account}`)

// ------------------------------------------------------------------ gas for the card keys and the walk's wallet

const gasTargets: [string, Address, bigint][] = [
  ["card-settler", UCHI_ADDRESSES.cardSettler, parseEther("0.01")],
  ["card-relayer-1", UCHI_ADDRESSES.cardRelayer1, parseEther("0.02")],
  ["card-relayer-2", UCHI_ADDRESSES.cardRelayer2, parseEther("0.003")],
  ["card-relayer-3", UCHI_ADDRESSES.cardRelayer3, parseEther("0.003")],
  ["card-relayer-4", UCHI_ADDRESSES.cardRelayer4, parseEther("0.003")],
  ["walk payer", payer.account.address, parseEther("0.003")],
]
for (const [label, to, amount] of gasTargets) {
  await step(`gas:${label}`, "34", `${formatEther(amount)} tQDAY to ${label}`, async () => {
    const have = await client.getBalance({ address: to })
    if (have >= amount) return { note: `already held ${formatEther(have)}` }
    return ok(await sendValue(w.deployer, to, amount - have))
  })
}

// ------------------------------------------------------------------ the account, grants and stops (no money moves)

await step(
  "op1",
  "36",
  "account made by its first operation (initCode, paymaster, passkey), granting two allowances",
  () =>
    opStep(
      [
        tusd("approve", [C.allowances, allow1.lifetimeCap + allow3.lifetimeCap]),
        call(C.allowances, abi.allowances, "approve", [allow1]),
        call(C.allowances, abi.allowances, "approve", [allow3]),
      ],
      true,
    ),
)

await step(
  "grantBySignature",
  "22",
  "allowance granted with the passkey's ERC-7739 signature, sent by the relayer",
  async () => {
    const appSeparator = domainSeparator({
      domain: {
        name: "Uchi Allowances",
        version: "1",
        chainId: AEVUM_CHAIN_ID,
        verifyingContract: C.allowances,
      },
    })
    const contentsHash = hashStruct({
      data: allow2,
      primaryType: "Allowance",
      types: allowanceTypes,
    })
    const sig = erc7739Sign(
      passkey,
      account,
      AEVUM_CHAIN_ID,
      appSeparator,
      contentsHash,
      ALLOWANCE_TYPE,
    )
    return ok(
      await send(w.relayer, call(C.allowances, abi.allowances, "approveWithSig", [allow2, sig])),
    )
  },
)

await step(
  "revokeAsSpender",
  "27",
  "allowance stopped by its spender's signature (Stop on a chat card)",
  async () => {
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 300)
    const digest = await read<Hex>(C.allowances, abi.allowances, "hashRevoke", [id2, deadline])
    const sig = await signHash(digest, keeperKey)
    return ok(
      await send(
        w.relayer,
        call(C.allowances, abi.allowances, "revokeAsSpender", [id2, deadline, sig]),
      ),
    )
  },
)

await step(
  "op2",
  "36",
  "second operation, no initCode: the account stops an allowance and lowers its approval",
  () =>
    opStep([
      call(C.allowances, abi.allowances, "revoke", [id3]),
      tusd("approve", [C.allowances, allow1.lifetimeCap]),
    ]),
)

await step(
  "refusedUnknownMeter",
  "36",
  "bill to a meter the allowance doesn't list, refused",
  async () => {
    const { o, id, quote } = await order("oUnknown", account, cents(10), 1_800, unknownMeter)
    return refused(w.relayer, await payBillCall(o, id, quote, id1), "RecipientNotAllowed")
  },
)

await step("refusedOverMost", "36", "bill over the most per bill, refused", async () => {
  const { o, id, quote } = await order("oTooBig", account, cents(40), 1_800)
  return refused(w.relayer, await payBillCall(o, id, quote, id1), "OverMaxPerSpend")
})

await step(
  "refusedShopKind",
  "36",
  "card purchase at a kind of shop that's off (travel), refused",
  async () => {
    const c = await holdCall(
      random32(),
      cents(10),
      SHOP_KINDS.travel,
      Number(await now()) + 8 * 86_400,
    )
    return refused(w.cardRelayer, c, "ShopKindNotAllowed")
  },
)

// ------------------------------------------------------------------ money: needs test dollars

const balanceOf = (a: Address) =>
  read<bigint>(C.tusd8, abi.tusd8 as typeof abi.escrow, "balanceOf", [a])
const accountNeeds = cents(40)
const payerNeeds = cents(5)
const [deployerHas, accountHas, payerHas] = await Promise.all([
  balanceOf(UCHI_ADDRESSES.deployer),
  balanceOf(account),
  balanceOf(payer.account.address),
])
const short =
  (accountHas >= accountNeeds || state.steps.dollarsToAccount ? 0n : accountNeeds - accountHas) +
  (payerHas >= payerNeeds || state.steps.dollarsToPayer ? 0n : payerNeeds - payerHas)
if (short > deployerHas) {
  console.log(
    `\nStopped before the money steps: they need ${Number(short) / 1e6} tUSD8 on the deployer (${UCHI_ADDRESSES.deployer}), which holds ${Number(deployerHas) / 1e6}.`,
  )
  process.exit(0)
}

await step("dollarsToAccount", "36", "test dollars to the passkey account", async () =>
  accountHas >= accountNeeds
    ? { note: "already held" }
    : ok(await send(w.deployer, tusd("transfer", [account, accountNeeds - accountHas]))),
)
await step("dollarsToPayer", "36", "test dollars to an outside wallet", async () =>
  payerHas >= payerNeeds
    ? { note: "already held" }
    : ok(await send(w.deployer, tusd("transfer", [payer.account.address, payerNeeds - payerHas]))),
)

// Bills
const b1 = await order("o1", account, cents(5), 1_800)
await step("op3PayBill", "36", "bill paid in one operation: approve and fund ($0.05)", () =>
  used(
    "o1",
    opStep([
      tusd("approve", [C.escrow, b1.o.amount]),
      call(C.escrow, abi.escrow, "fundBySender", [b1.o, b1.quote]),
    ]),
  ),
)
await step("release", "36", "delivered: released to settlement", async () =>
  ok(
    await send(
      w.fulfiller,
      call(C.escrow, abi.escrow, "release", [b1.id, keccak256(stringToHex("walk token 1"))]),
    ),
  ),
)
await step("refundDelivered", "36", "refund after delivery ($0.01), from the reserve", async () =>
  ok(
    await send(
      w.refunder,
      call(C.escrow, abi.escrow, "refundDelivered", [b1.id, cents(1), random32()]),
    ),
  ),
)

const b2 = await order("o2", payer.account.address, cents(5), 1_800)
const authCall = async (): Promise<Call> => {
  const authSig = await payer.account.signTypedData({
    domain: { name: "tUSD8", version: "2", chainId: AEVUM_CHAIN_ID, verifyingContract: C.tusd8 },
    types: {
      ReceiveWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    },
    primaryType: "ReceiveWithAuthorization",
    message: {
      from: payer.account.address,
      to: C.escrow,
      value: b2.o.amount,
      validAfter: 0n,
      validBefore: BigInt(b2.o.payBy),
      nonce: b2.id,
    },
  })
  return call(C.escrow, abi.escrow, "fundWithAuthorization", [
    b2.o,
    b2.quote,
    payer.account.address,
    authSig,
  ])
}
await step(
  "payByAuthorization",
  "36",
  "bill paid by an outside wallet's signed authorization, sent by the relayer ($0.05)",
  async () => used("o2", send(w.relayer, await authCall()).then(ok)),
)
await step("refusedSecondFunding", "36", "the same bill funded a second time, refused", async () =>
  refused(w.relayer, await authCall(), "OrderAlreadyFunded"),
)
await step("refund", "36", "bill failed: refunded to the wallet", async () =>
  ok(await send(w.fulfiller, call(C.escrow, abi.escrow, "refund", [b2.id, 0]))),
)

const b3 = await order("o3", account, cents(10), 120)
await step(
  "payFromAllowance",
  "36",
  "bill paid from the allowance with the spender's signature ($0.10, 2-minute window)",
  async () => used("o3", send(w.relayer, await payBillCall(b3.o, b3.id, b3.quote, id1)).then(ok)),
)

// Card
const h2 = remember("h2", () => ({ id: random32(), expiresAt: t0 + 0 }))
await step("holdShort", "36", "card hold that lapses in about a minute ($0.05)", async () => {
  h2.expiresAt = Number(await now()) + 75
  state.data.h2 = h2
  save()
  return ok(
    await send(w.cardRelayer, await holdCall(h2.id, cents(5), SHOP_KINDS.groceries, h2.expiresAt)),
  )
})
const h1 = remember("h1", () => random32())
await step("hold", "36", "card hold: food and drink ($0.20, 8 days)", async () =>
  ok(
    await send(
      w.cardRelayer,
      await holdCall(h1, cents(20), SHOP_KINDS.foodAndDrink, Number(await now()) + 8 * 86_400),
    ),
  ),
)
await step(
  "refusedOverCapBill",
  "36",
  "bill over what's left this period ($0.30), refused",
  async () => {
    const { o, id, quote } = await order("oOverCap", account, cents(30), 1_800)
    return refused(w.relayer, await payBillCall(o, id, quote, id1), "AllowanceExceeded")
  },
)
await step(
  "refusedOverCapHold",
  "36",
  "card purchase over what's left this period ($0.30), refused",
  async () => {
    const c = await holdCall(
      random32(),
      cents(30),
      SHOP_KINDS.groceries,
      Number(await now()) + 8 * 86_400,
    )
    return refused(w.cardRelayer, c, "AllowanceExceeded")
  },
)
await step("partCharge", "36", "the shop charged part of the hold ($0.08)", async () =>
  ok(await send(w.settler, call(C.holds, abi.holds, "capture", [h1, cents(8), random32()]))),
)
await step("restReturned", "36", "the rest came back ($0.12)", async () =>
  ok(await send(w.settler, call(C.holds, abi.holds, "release", [h1, cents(12), 1, random32()]))),
)
await step(
  "refundCaptured",
  "36",
  "the shop refunded the charge ($0.08), from the reserve",
  async () =>
    ok(
      await send(w.settler, call(C.holds, abi.holds, "refundCaptured", [h1, cents(8), random32()])),
    ),
)

// Deadlines: anyone may send the money back once they pass.
const o3State = await read<readonly unknown[]>(C.escrow, abi.escrow, "orders", [b3.id])
const deliverBy = BigInt(o3State[1] as number)
await waitUntil((deliverBy > BigInt(h2.expiresAt) ? deliverBy : BigInt(h2.expiresAt)) + 2n)
await step("refundExpired", "36", "bill past its deadline sent back by a stranger", async () =>
  ok(await send(payer, call(C.escrow, abi.escrow, "refundExpired", [b3.id]))),
)
await step("releaseExpired", "36", "card hold past its life sent back by a stranger", async () =>
  ok(await send(payer, call(C.holds, abi.holds, "releaseExpired", [h2.id]))),
)

// What a card owes
await step("recordOwed", "36", "a charge with no approval recorded as owed ($0.03)", async () =>
  ok(await send(w.settler, call(C.holds, abi.holds, "recordOwed", [random32(), id1, cents(3)]))),
)
await step("refusedWhileOwed", "36", "card purchase while something is owed, refused", async () => {
  const c = await holdCall(
    random32(),
    cents(5),
    SHOP_KINDS.groceries,
    Number(await now()) + 8 * 86_400,
  )
  return refused(w.cardRelayer, c, "OwedOpen")
})
await step("op4PayOwed", "36", "owed paid in one operation: approve and pay", () =>
  opStep([
    tusd("approve", [C.holds, cents(3)]),
    call(C.holds, abi.holds, "payOwed", [account, cents(3)]),
  ]),
)

// ------------------------------------------------------------------ the record

console.log("\n| Step | Check | Transaction |\n|---|---|---|")
for (const s of Object.values(state.steps)) {
  if (!s.tx) continue
  console.log(
    `| ${s.what}${s.refusal ? ` (\`${s.refusal.split("(")[0]}\`)` : ""} | ${s.check} | [${s.tx.slice(0, 10)}…](${txLink(s.tx)}) |`,
  )
}
const [acct, held, holdsHeld, owed] = await Promise.all([
  balanceOf(account),
  read<bigint>(C.escrow, abi.escrow, "totalHeld"),
  read<bigint>(C.holds, abi.holds, "totalHeld"),
  read<bigint>(C.holds, abi.holds, "owed", [account]),
])
console.log(
  `\nAccount holds ${Number(acct) / 1e6} tUSD8; bills held ${Number(held) / 1e6}; card held ${Number(holdsHeld) / 1e6}; owed ${Number(owed) / 1e6}.`,
)
