#!/usr/bin/env tsx
// Deploys Uchi's contracts on Aevum testnet with the numbers in packages/config.
//   pnpm --filter @uchi/contracts deploy:dry     simulate against Aevum (nothing sent)
//   pnpm --filter @uchi/contracts deploy:aevum   send, verify on the explorer, record addresses, scan the live code
// Keys are read from ~/.uchi/ in this process and handed to forge in its environment: never printed, never on a
// command line, never written anywhere else.
import { execFileSync, spawnSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  AEVUM_CHAIN_ID,
  AEVUM_CONTRACTS,
  AEVUM_EXPLORER_URL,
  AEVUM_GAS_PRICE_WEI,
  AEVUM_RPC_URL,
  BILL_CEILINGS,
  BILL_DELIVER_WINDOW_S,
  BILL_LIMITS,
  BILL_REFUND_WINDOW_S,
  CARD_CEILINGS,
  CARD_HOLD_LIFE_S,
  CARD_LIMITS,
  CARD_REFUND_WINDOW_S,
  type HeldMoneyLimits,
  PAYMASTER_DEPOSIT_WEI,
  PAYMASTER_MAX_COST_PER_OP_WEI,
  REFUND_RESERVE_APPROVAL,
  REFUND_RESERVE_KEY,
  UCHI_ADDRESSES,
  UCHI_CONTRACTS,
} from "@uchi/config"
import { getAddress } from "viem"
import { keyOf } from "./lib/keys.ts"

// --record: write deployments.ts from the last broadcast again, sending nothing (a check after it failed)
const record = process.argv.includes("--record")
const broadcast = process.argv.includes("--broadcast") || record
// only the three money contracts: people's accounts (the factory) and the paymaster stay where they are
const keepAccounts = process.argv.includes("--keep-accounts")
// only Invoices (S06b): every other contract stays where it is
const onlyInvoices = process.argv.includes("--only-invoices")
// only InvoiceInboxes (S07, pay an invoice by plain transfer), for the Invoices already deployed
const onlyInboxes = process.argv.includes("--only-inboxes")
const root = new URL("..", import.meta.url).pathname

const limits = (l: HeldMoneyLimits) => ({
  maxItem: l.maxItem.toString(),
  maxHeldPerAccount: l.maxHeldPerAccount.toString(),
  maxHeldTotal: l.maxHeldTotal.toString(),
  maxSettledPerDay: l.maxSettledPerDay.toString(),
})

const reserve = UCHI_ADDRESSES[REFUND_RESERVE_KEY]
const params = {
  token: AEVUM_CONTRACTS.tusd8,
  settlement: UCHI_ADDRESSES.settlement,
  reserve,
  admin: UCHI_ADDRESSES.deployer,
  billCeilings: limits(BILL_CEILINGS),
  billLimits: limits(BILL_LIMITS),
  billWindows: {
    minDeliver: BILL_DELIVER_WINDOW_S.min,
    maxDeliver: BILL_DELIVER_WINDOW_S.max,
    refund: BILL_REFUND_WINDOW_S,
  },
  cardCeilings: limits(CARD_CEILINGS),
  cardLimits: limits(CARD_LIMITS),
  cardWindows: {
    minHoldLife: CARD_HOLD_LIFE_S.min,
    maxHoldLife: CARD_HOLD_LIFE_S.max,
    refund: CARD_REFUND_WINDOW_S,
  },
  paymasterSigner: UCHI_ADDRESSES.paymasterSigner,
  paymasterMaxCostPerOpWei: PAYMASTER_MAX_COST_PER_OP_WEI.toString(),
  paymasterDepositWei: PAYMASTER_DEPOSIT_WEI.toString(),
  reserveApproval: REFUND_RESERVE_APPROVAL.toString(),
  reserveGasWei: "5000000000000000",
  roles: {
    quoter: UCHI_ADDRESSES.quoter,
    fulfiller: UCHI_ADDRESSES.fulfiller,
    refunder: UCHI_ADDRESSES.refunder,
    pauser: UCHI_ADDRESSES.deployer,
    cardSettler: UCHI_ADDRESSES.cardSettler,
  },
}
mkdirSync(join(root, "deploy"), { recursive: true })
writeFileSync(join(root, "deploy/params.json"), `${JSON.stringify(params, null, 2)}\n`)

const args = [
  "script",
  "script/Deploy.s.sol:Deploy",
  "--rpc-url",
  AEVUM_RPC_URL,
  "--slow",
  "--legacy",
  "--with-gas-price",
  AEVUM_GAS_PRICE_WEI.toString(),
]
if (broadcast) {
  args.push(
    "--broadcast",
    "--verify",
    "--verifier",
    "blockscout",
    "--verifier-url",
    `${AEVUM_EXPLORER_URL}/api/`,
  )
}
const run = record
  ? { status: 0 }
  : spawnSync("forge", args, {
      cwd: root,
      stdio: "inherit",
      env: {
        ...process.env,
        UCHI_DEPLOYER_KEY: keyOf("deployer"),
        UCHI_RESERVE_KEY: keyOf(REFUND_RESERVE_KEY),
        UCHI_KEEP_ACCOUNTS: keepAccounts ? "1" : "0",
        UCHI_ONLY_INVOICES: onlyInvoices ? "1" : "0",
        UCHI_ONLY_INBOXES: onlyInboxes ? "1" : "0",
        UCHI_INVOICES: UCHI_CONTRACTS.invoices.address,
      },
    })
if (run.status !== 0) process.exit(run.status ?? 1)
if (!broadcast) process.exit(0)

// ------------------------------------------------------------------ record what was deployed

type Tx = {
  hash: string
  transactionType: string
  contractName: string | null
  contractAddress: string | null
  additionalContracts?: { address: string; transactionType: string }[]
}
type Receipt = { transactionHash: string; blockNumber: string }
const latest = JSON.parse(
  readFileSync(join(root, `broadcast/Deploy.s.sol/${AEVUM_CHAIN_ID}/run-latest.json`), "utf8"),
) as { transactions: Tx[]; receipts: Receipt[] }
const blockOf = (hash: string) => {
  const r = latest.receipts.find((x) => x.transactionHash === hash)
  return r ? Number(BigInt(r.blockNumber)) : 0
}

const deployed: Record<string, { address: string; tx: string; block: number }> = {}
const names: Record<string, string> = {
  Allowances: "allowances",
  BillEscrow: "billEscrow",
  CardHolds: "cardHolds",
  BillAccountFactory: "accountFactory",
  BillPaymaster: "paymaster",
  Invoices: "invoices",
  InvoiceInboxes: "invoiceInboxes",
}
for (const t of latest.transactions) {
  if (t.transactionType !== "CREATE" || !t.contractName || !t.contractAddress) continue
  const key = names[t.contractName]
  if (!key) continue
  deployed[key] = { address: getAddress(t.contractAddress), tx: t.hash, block: blockOf(t.hash) }
  if (key === "accountFactory" && t.additionalContracts?.[0]) {
    deployed.accountImplementation = {
      address: getAddress(t.additionalContracts[0].address),
      tx: t.hash,
      block: blockOf(t.hash),
    }
  }
}
const kept = onlyInboxes
  ? ([
      "allowances",
      "billEscrow",
      "cardHolds",
      "accountFactory",
      "accountImplementation",
      "paymaster",
      "invoices",
    ] as const)
  : onlyInvoices
    ? ([
        "allowances",
        "billEscrow",
        "cardHolds",
        "accountFactory",
        "accountImplementation",
        "paymaster",
      ] as const)
    : keepAccounts
      ? (["accountFactory", "accountImplementation", "paymaster"] as const)
      : []
{
  for (const k of kept) {
    const c = UCHI_CONTRACTS[k]
    deployed[k] = { address: c.address, tx: c.creationTx, block: c.block }
  }
}
for (const k of [...Object.values(names), "accountImplementation"]) {
  if (!deployed[k]) throw new Error(`no address recorded for ${k}`)
}

// The live code must use no opcode Aevum lacks.
for (const [k, d] of Object.entries(deployed)) {
  const code = execFileSync("cast", ["code", d.address, "--rpc-url", AEVUM_RPC_URL], {
    encoding: "utf8",
  }).trim()
  execFileSync("node", ["scripts/check-shanghai.mjs", "--code", code], { cwd: root, stdio: "pipe" })
  console.log(`✓ ${k} ${d.address} Shanghai-safe`)
}

const lines = Object.entries(deployed)
  .map(
    ([k, d]) =>
      `  ${k}: {\n    address: "${d.address}",\n    creationTx: "${d.tx}",\n    block: ${d.block},\n  },`,
  )
  .join("\n")
writeFileSync(
  join(root, "../config/src/deployments.ts"),
  `/**
 * Uchi's contracts on Aevum testnet (chain ${AEVUM_CHAIN_ID}), written by packages/contracts/scripts/deploy.ts.
 * Explorer: ${AEVUM_EXPLORER_URL}/address/<address>
 */
export const UCHI_CONTRACTS = {
${lines}
} as const

export type UchiContract = keyof typeof UCHI_CONTRACTS
`,
)
console.log("Wrote packages/config/src/deployments.ts")
