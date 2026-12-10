// Aevum clients and small helpers shared by the walk and the timing run.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  AEVUM_CHAIN_ID,
  AEVUM_CHAIN_NAME,
  AEVUM_EXPLORER_URL,
  AEVUM_GAS_PRICE_WEI,
  AEVUM_NATIVE_SYMBOL,
  AEVUM_RPC_URL,
} from "@uchi/config"
import {
  type Abi,
  type Address,
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  defineChain,
  encodeFunctionData,
  type Hex,
  http,
  type PublicClient,
  type TransactionReceipt,
} from "viem"
import { privateKeyToAccount } from "viem/accounts"

export const aevum = defineChain({
  id: AEVUM_CHAIN_ID,
  name: AEVUM_CHAIN_NAME,
  nativeCurrency: { name: AEVUM_NATIVE_SYMBOL, symbol: AEVUM_NATIVE_SYMBOL, decimals: 18 },
  rpcUrls: { default: { http: [AEVUM_RPC_URL] } },
  blockExplorers: { default: { name: "Aevum explorer", url: AEVUM_EXPLORER_URL } },
})

export const client: PublicClient = createPublicClient({
  chain: aevum,
  transport: http(AEVUM_RPC_URL, { retryCount: 3, timeout: 20_000 }),
  pollingInterval: 300,
})

const root = new URL("../..", import.meta.url).pathname

/** A contract's ABI from Foundry's build output (run `pnpm build` first). */
export function abiOf(name: string): Abi {
  return JSON.parse(readFileSync(join(root, `out/${name}.sol/${name}.json`), "utf8")).abi as Abi
}

/** Every custom error Uchi's contracts can raise, to name a refusal. */
const errorsAbi: Abi = [
  "Allowances",
  "BillEscrow",
  "CardHolds",
  "BillAccount",
  "BillPaymaster",
  "Invoices",
]
  .flatMap((n) => abiOf(n))
  .filter((x) => x.type === "error")

export const txLink = (hash: Hex) => `${AEVUM_EXPLORER_URL}/tx/${hash}`
export const addressLink = (a: Address) => `${AEVUM_EXPLORER_URL}/address/${a}`

export function wallet(privateKey: Hex) {
  const account = privateKeyToAccount(privateKey)
  return createWalletClient({
    account,
    chain: aevum,
    transport: http(AEVUM_RPC_URL, { timeout: 20_000 }),
  })
}

export type Wallet = ReturnType<typeof wallet>

export type Call = {
  to: Address
  abi: Abi
  functionName: string
  args?: readonly unknown[]
  value?: bigint
}

export const encode = (c: Call): Hex =>
  encodeFunctionData({ abi: c.abi, functionName: c.functionName, args: c.args ?? [] })

/** Sends one call as a legacy transaction at Aevum's flat price and waits until it is mined. */
export async function send(w: Wallet, c: Call, gas?: bigint): Promise<TransactionReceipt> {
  const hash = await w.sendTransaction({
    to: c.to,
    data: encode(c),
    value: c.value ?? 0n,
    gasPrice: AEVUM_GAS_PRICE_WEI,
    type: "legacy",
    ...(gas ? { gas } : {}),
  })
  return client.waitForTransactionReceipt({ hash, pollingInterval: 300, timeout: 120_000 })
}

/** Sends native coin (tQDAY) and waits until it is mined. */
export async function sendValue(
  w: Wallet,
  to: Address,
  value: bigint,
): Promise<TransactionReceipt> {
  const hash = await w.sendTransaction({ to, value, gasPrice: AEVUM_GAS_PRICE_WEI, type: "legacy" })
  return client.waitForTransactionReceipt({ hash, pollingInterval: 300, timeout: 120_000 })
}

/** The name and arguments of the custom error a call reverts with, or null if it would succeed. */
export async function refusalOf(
  from: Address,
  c: Call,
): Promise<{ name: string; args: readonly unknown[] } | null> {
  try {
    await client.call({ account: from, to: c.to, data: encode(c), value: c.value ?? 0n })
    return null
  } catch (e) {
    const data = revertData(e)
    if (!data) throw e
    const decoded = decodeErrorResult({ abi: errorsAbi, data })
    return { name: decoded.errorName, args: decoded.args ?? [] }
  }
}

function revertData(e: unknown): Hex | undefined {
  if (!(e instanceof BaseError)) return undefined
  const reverted = e.walk((x) => x instanceof ContractFunctionRevertedError)
  if (reverted instanceof ContractFunctionRevertedError && reverted.raw) return reverted.raw
  const withData = e.walk((x) => typeof (x as { data?: unknown }).data === "string") as {
    data?: Hex
  } | null
  return withData?.data
}

/**
 * Sends a call the contracts must refuse, so the refusal sits on chain with a link: first checks it reverts with
 * `expected`, then sends it with a fixed gas limit (an estimate would stop it before it is sent).
 */
export async function sendRefused(
  w: Wallet,
  c: Call,
  expected: string,
): Promise<{ receipt: TransactionReceipt; error: { name: string; args: readonly unknown[] } }> {
  const error = await refusalOf(w.account.address, c)
  if (!error) throw new Error(`${c.functionName} would succeed; expected ${expected}`)
  if (error.name !== expected)
    throw new Error(`${c.functionName} refused with ${error.name}; expected ${expected}`)
  const receipt = await send(w, c, 600_000n)
  if (receipt.status !== "reverted") throw new Error(`${c.functionName} went through on chain`)
  return { receipt, error }
}

export async function waitUntil(seconds: bigint): Promise<void> {
  for (;;) {
    const b = await client.getBlock({ blockTag: "latest" })
    if (b.timestamp >= seconds) return
    await new Promise((r) => setTimeout(r, Math.min(5_000, Number(seconds - b.timestamp) * 1_000)))
  }
}

export const now = async () => (await client.getBlock({ blockTag: "latest" })).timestamp
