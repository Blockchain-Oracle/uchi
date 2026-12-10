/** Aevum from the server: one public client, the bundler's JSON-RPC, and reads Uchi needs often. */
import { addresses, aevum, billEscrowAbi, cardHoldsAbi, ESCROW_STATUS } from "@uchi/chain"
import {
  AEVUM_BUNDLER_URL,
  AEVUM_EXPLORER_URL,
  AEVUM_HEAD_READ_MS,
  AEVUM_RPC_URL,
  AEVUM_STOPPED_MS,
  BUNDLER_TIMEOUT_MS,
} from "@uchi/config"
import type { ChainStatus } from "@uchi/core"
import { type Address, createPublicClient, erc20Abi, type Hex, http, type PublicClient } from "viem"
import { entryPoint07Abi } from "viem/account-abstraction"
import { env } from "./env.ts"

let client: PublicClient | null = null
export function publicClient(): PublicClient {
  if (!client) {
    client = createPublicClient({
      chain: aevum,
      transport: http(env.rpcUrl() ?? AEVUM_RPC_URL, { retryCount: 2, timeout: 15_000 }),
      batch: { multicall: true },
    })
  }
  return client
}

const within = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ms))])

let headRead: { at: number; value: Promise<number | null> } | null = null
/**
 * When Aevum made its newest block (ms since epoch), by the fresher of our RPC and the explorer's own node: our RPC
 * alone can lag minutes behind a running chain (10 Dec 22:55). Null when neither answers.
 */
export function aevumHeadAt(): Promise<number | null> {
  const now = Date.now()
  if (headRead && now - headRead.at < AEVUM_HEAD_READ_MS) return headRead.value
  const value = (async () => {
    const [rpc, explorer] = await Promise.all([
      within(
        publicClient()
          .getBlock({ blockTag: "latest" })
          .then((b) => Number(b.timestamp) * 1000),
        4_000,
      ),
      within(
        fetch(`${AEVUM_EXPLORER_URL}/api/v2/blocks?type=block`, { cache: "no-store" })
          .then((r) => (r.ok ? (r.json() as Promise<{ items?: { timestamp?: string }[] }>) : null))
          .then((j) => {
            const at = Date.parse(j?.items?.[0]?.timestamp ?? "")
            return Number.isFinite(at) ? at : null
          }),
        4_000,
      ),
    ])
    const known = [rpc, explorer].filter((x): x is number => typeof x === "number")
    return known.length ? Math.max(...known) : null
  })()
  headRead = { at: now, value }
  return value
}

/** Since when Aevum has made no block, once that is longer than AEVUM_STOPPED_MS; null while it runs or unknown. */
export async function aevumStoppedSince(now = Date.now()): Promise<Date | null> {
  const at = await aevumHeadAt()
  return at !== null && now - at > AEVUM_STOPPED_MS ? new Date(at) : null
}

/** Thrown by buildOperation while Aevum has stopped: nothing is prepared that could only wait and block the account. */
export class AevumStopped extends Error {
  readonly since: Date
  constructor(since: Date) {
    super(`Aevum has made no block since ${since.toISOString()}`)
    this.since = since
  }
}

export class BundlerError extends Error {
  readonly code: number
  readonly data: unknown
  constructor(method: string, code: number, message: string, data: unknown) {
    super(`${method}: ${code} ${message}`)
    this.code = code
    this.data = data
  }
}

let rpcId = 0
/** One bundler call. A network failure or timeout throws a plain Error (nothing is known); a refusal, BundlerError. */
export async function bundler<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(AEVUM_BUNDLER_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
    signal: AbortSignal.timeout(BUNDLER_TIMEOUT_MS),
  })
  const body = (await res.json()) as {
    result?: T
    error?: { code: number; message: string; data?: unknown }
  }
  if (body.error)
    throw new BundlerError(method, body.error.code, body.error.message, body.error.data)
  return body.result as T
}

export type UserOpReceipt = {
  success: boolean
  actualGasCost: Hex
  receipt: { transactionHash: Hex; blockNumber: Hex }
}

export const getUserOpReceipt = (hash: Hex) =>
  bundler<UserOpReceipt | null>("eth_getUserOperationReceipt", [hash])

export async function balanceOf(address: Address): Promise<bigint> {
  return publicClient().readContract({
    address: addresses.tusd8,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [address],
  })
}

export async function hasCode(address: Address): Promise<boolean> {
  const code = await publicClient().getCode({ address })
  return code !== undefined && code !== "0x"
}

export async function accountNonce(address: Address): Promise<bigint> {
  return publicClient().readContract({
    address: addresses.entryPoint,
    abi: entryPoint07Abi,
    functionName: "getNonce",
    args: [address, 0n],
  })
}

export type ChainOrder = { status: ChainStatus; payer: Address; deliverBy: number; amount: bigint }

/** BillEscrow's record of each order, read in one multicall. */
export async function readOrders(orderIds: readonly Hex[]): Promise<ChainOrder[]> {
  if (orderIds.length === 0) return []
  const results = await publicClient().multicall({
    allowFailure: false,
    contracts: orderIds.map((id) => ({
      address: addresses.billEscrow,
      abi: billEscrowAbi,
      functionName: "orders" as const,
      args: [id] as const,
    })),
  })
  return results.map((r) => {
    const [payer, deliverBy, status, , amount] = r as unknown as readonly [
      Address,
      number,
      number,
      number,
      bigint,
    ]
    return { payer, deliverBy: Number(deliverBy), status: ESCROW_STATUS[status] ?? "none", amount }
  })
}

export const headBlock = () => publicClient().getBlockNumber()

let pausedCache: { at: number; value: boolean } | null = null
/** BillEscrow's intake switch (new orders refused while on), cached for 10 s. */
export async function intakePaused(): Promise<boolean> {
  if (pausedCache && Date.now() - pausedCache.at < 10_000) return pausedCache.value
  const value = await publicClient().readContract({
    address: addresses.billEscrow,
    abi: billEscrowAbi,
    functionName: "intakePaused",
  })
  pausedCache = { at: Date.now(), value }
  return value
}

let depositCache: { at: number; value: bigint } | null = null
/** The paymaster's deposit at the EntryPoint (what sponsored operations draw on), cached for 30 s. */
export async function paymasterDeposit(): Promise<bigint> {
  if (depositCache && Date.now() - depositCache.at < 30_000) return depositCache.value
  const value = await publicClient().readContract({
    address: addresses.entryPoint,
    abi: entryPoint07Abi,
    functionName: "balanceOf",
    args: [addresses.paymaster],
  })
  depositCache = { at: Date.now(), value }
  return value
}

/** What BillEscrow holds for this account right now (counted against its per-account limit). */
export async function heldOf(account: Address): Promise<bigint> {
  return publicClient().readContract({
    address: addresses.billEscrow,
    abi: billEscrowAbi,
    functionName: "heldOf",
    args: [account],
  })
}

/** What the account's card purchases hold on Aevum right now (the card's own escrow). */
export async function cardHeldOf(account: Address): Promise<bigint> {
  return publicClient().readContract({
    address: addresses.cardHolds,
    abi: cardHoldsAbi,
    functionName: "heldOf",
    args: [account],
  })
}
