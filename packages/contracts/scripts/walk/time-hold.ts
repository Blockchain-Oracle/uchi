#!/usr/bin/env tsx
// Times the card's on-chain hold on Aevum: 20 purchases of $0.01, one in flight, each signed by the card key,
// sent by card relayer 1 and waited for until its receipt is seen. Then every hold is returned.
//   pnpm --filter @uchi/contracts time:hold
// Needs the walk's account and allowance (run `pnpm walk` first) and $0.20 in that account.
import { randomBytes } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  AEVUM_CHAIN_ID,
  AEVUM_GAS_PRICE_WEI,
  EIP712_DOMAINS,
  SHOP_KINDS,
  UCHI_CONTRACTS,
} from "@uchi/config"
import {
  type Address,
  encodeFunctionData,
  type Hex,
  hashTypedData,
  type TransactionReceipt,
} from "viem"
import { privateKeyToAccount, sign } from "viem/accounts"
import { abiOf, client, send, txLink, wallet } from "../lib/chain.ts"
import { keyOf, walkKeys } from "../lib/keys.ts"

const RUNS = 20
const AMOUNT = 10_000n // $0.01
const HOLD_GAS = 600_000n
const root = new URL("../..", import.meta.url).pathname
const walkState = JSON.parse(readFileSync(join(root, `deploy/walk-${AEVUM_CHAIN_ID}.json`), "utf8"))
const allowances = UCHI_CONTRACTS.allowances.address as Address
const holds = UCHI_CONTRACTS.cardHolds.address as Address
const allowancesAbi = abiOf("Allowances")
const holdsAbi = abiOf("CardHolds")

const cardKey = walkKeys().cardKey
const relayer = privateKeyToAccount(keyOf("cardRelayer1"))
const settler = wallet(keyOf("cardSettler"))
const allowanceId = (await client.readContract({
  address: allowances,
  abi: allowancesAbi,
  functionName: "hashAllowance",
  args: [
    Object.fromEntries(
      Object.entries(walkState.data.allow1).map(([k, v]) => [
        k,
        typeof v === "string" && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v,
      ]),
    ),
  ],
})) as Hex

const domain = {
  name: EIP712_DOMAINS.allowances.name,
  version: EIP712_DOMAINS.allowances.version,
  chainId: AEVUM_CHAIN_ID,
  verifyingContract: allowances,
} as const
const types = {
  Hold: [
    { name: "allowanceId", type: "bytes32" },
    { name: "holdId", type: "bytes32" },
    { name: "asked", type: "uint128" },
    { name: "amount", type: "uint128" },
    { name: "shopKind", type: "uint8" },
    { name: "expiresAt", type: "uint48" },
    { name: "deadline", type: "uint256" },
  ],
} as const

type Run = {
  holdId: Hex
  tx: Hex
  signMs: number
  sendMs: number
  minedMs: number
  totalMs: number
  block: bigint
}
const runs: Run[] = []
let nonce = await client.getTransactionCount({ address: relayer.address, blockTag: "pending" })
const chainNow = Number((await client.getBlock({ blockTag: "latest" })).timestamp)
const clockOffset = chainNow - Math.floor(Date.now() / 1000)

for (let i = 0; i < RUNS; i++) {
  const t0 = performance.now()
  // What the gateway does when the issuer asks: sign the hold with the card's key, build and sign the transaction.
  const holdId = `0x${randomBytes(32).toString("hex")}` as Hex
  const nowChain = Math.floor(Date.now() / 1000) + clockOffset
  const expiresAt = nowChain + 8 * 86_400
  const deadline = BigInt(nowChain + 60)
  const digest = hashTypedData({
    domain,
    types,
    primaryType: "Hold",
    message: {
      allowanceId,
      holdId,
      asked: AMOUNT,
      amount: AMOUNT,
      shopKind: SHOP_KINDS.subscriptions,
      expiresAt,
      deadline,
    },
  })
  const sig = await sign({ hash: digest, privateKey: cardKey, to: "hex" })
  const raw = await relayer.signTransaction({
    to: allowances,
    data: encodeFunctionData({
      abi: allowancesAbi,
      functionName: "holdWithSig",
      args: [
        allowanceId,
        holdId,
        AMOUNT,
        AMOUNT,
        SHOP_KINDS.subscriptions,
        expiresAt,
        deadline,
        sig,
      ],
    }),
    nonce: nonce++,
    gas: HOLD_GAS,
    gasPrice: AEVUM_GAS_PRICE_WEI,
    chainId: AEVUM_CHAIN_ID,
    type: "legacy",
  })
  const t1 = performance.now()
  const tx = await client.sendRawTransaction({ serializedTransaction: raw })
  const t2 = performance.now()
  let receipt: TransactionReceipt | null = null
  while (!receipt) {
    receipt = await client.getTransactionReceipt({ hash: tx }).catch(() => null)
    if (!receipt) await new Promise((r) => setTimeout(r, 100))
  }
  const t3 = performance.now()
  if (receipt.status !== "success") throw new Error(`hold ${i + 1} reverted: ${txLink(tx)}`)
  runs.push({
    holdId,
    tx,
    signMs: Math.round(t1 - t0),
    sendMs: Math.round(t2 - t1),
    minedMs: Math.round(t3 - t2),
    totalMs: Math.round(t3 - t0),
    block: receipt.blockNumber,
  })
  console.log(`${String(i + 1).padStart(2)}  ${Math.round(t3 - t0)} ms  ${txLink(tx)}`)
}

const totals = runs.map((r) => r.totalMs).sort((a, b) => a - b)
const pick = (q: number) => totals[Math.min(totals.length - 1, Math.ceil(q * totals.length) - 1)]
const summary = {
  runs: RUNS,
  p50: pick(0.5),
  p95: pick(0.95),
  worst: totals[totals.length - 1],
  best: totals[0],
}
console.log(
  `\np50 ${summary.p50} ms · p95 ${summary.p95} ms · worst ${summary.worst} ms · best ${summary.best} ms`,
)

writeFileSync(
  join(root, `deploy/time-hold-${AEVUM_CHAIN_ID}.json`),
  `${JSON.stringify({ at: new Date().toISOString(), from: "this Mac (Lagos), public RPC", summary, runs }, (_k, v) => (typeof v === "bigint" ? Number(v) : v), 2)}\n`,
)

// Give every hold back, so the account's money and its period are as before.
for (const r of runs) {
  await send(settler, {
    to: holds,
    abi: holdsAbi,
    functionName: "release",
    args: [r.holdId, AMOUNT, 0, `0x${randomBytes(32).toString("hex")}`],
  })
}
console.log(`Returned all ${RUNS} holds.`)
