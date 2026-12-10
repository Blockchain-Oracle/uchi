/**
 * Every transaction from Uchi's own keys goes through its key's lane (acceptance/S02.md D-S02-12): owned by one
 * process through a Postgres advisory lock, one send in flight, the signed bytes and hash saved before broadcast,
 * a stuck send replaced at the same nonce with a 15% higher price at most three times (then the lane stops and an
 * alarm goes up), and "done" only on a receipt with status 1 and two confirmations.
 */
import {
  allowancesAbi,
  billAccountAbi,
  billEscrowAbi,
  billPaymasterAbi,
  cardHoldsAbi,
  invoicesAbi,
} from "@uchi/chain"
import {
  AEVUM_CHAIN_ID,
  AEVUM_GAS_PRICE_WEI,
  CHAIN_SEND_BUMP_PERCENT,
  CHAIN_SEND_CONFIRMATIONS,
  CHAIN_SEND_MAX_BUMPS,
  CHAIN_SEND_STUCK_AFTER_MS,
  UCHI_ADDRESSES,
} from "@uchi/config"
import { alarm, chainSend, type Db, lane } from "@uchi/db"
import { and, eq, inArray, isNull, sql } from "drizzle-orm"
import type postgres from "postgres"
import {
  type Abi,
  type Address,
  BaseError,
  decodeErrorResult,
  encodeFunctionData,
  type Hex,
  keccak256,
  type TransactionReceipt,
} from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { raiseAlarm } from "./alarms.ts"
import { publicClient } from "./chain.ts"
import { env } from "./env.ts"

export const LANES = {
  fulfiller: "FULFILLER",
  refunder: "REFUNDER",
  treasury: "TREASURY",
  settlement: "SETTLEMENT",
  relayer: "RELAYER",
  /** The card's settler: capture, release, refunds and owed in `CardHolds` (the worker). */
  cardSettler: "CARD_SETTLER",
} as const
export type LaneName = keyof typeof LANES

const lockId = (name: LaneName) =>
  BigInt.asIntN(64, BigInt(keccak256(new TextEncoder().encode(`lane:${name}`)).slice(0, 18)))

/**
 * Holds this process's lanes. The locks live on one reserved connection for the process's life: if another
 * container still holds a lane (a deploy overlapping), `claim` keeps trying and this process sends nothing on it.
 */
export class LaneOwner {
  private conn: postgres.ReservedSql | null = null
  private readonly owned = new Set<LaneName>()
  private readonly sql: postgres.Sql
  constructor(sql: postgres.Sql) {
    this.sql = sql
  }

  async claim(names: readonly LaneName[]): Promise<LaneName[]> {
    if (!this.conn) this.conn = await this.sql.reserve()
    for (const name of names) {
      if (this.owned.has(name)) continue
      const [row] = await this.conn<
        { ok: boolean }[]
      >`select pg_try_advisory_lock(${lockId(name).toString()}::bigint) as ok`
      if (row?.ok) this.owned.add(name)
    }
    return [...this.owned]
  }

  owns(name: LaneName): boolean {
    return this.owned.has(name)
  }

  /**
   * True once this process holds the lane, claiming it now if it doesn't yet: a deploy's overlap has ended since
   * start-up, or the reserved connection was lost (then a fresh one is reserved on the next try).
   */
  async ensure(name: LaneName): Promise<boolean> {
    if (this.owned.has(name)) return true
    try {
      await this.claim([name])
    } catch {
      this.conn = null
      this.owned.clear()
    }
    return this.owned.has(name)
  }

  async release(): Promise<void> {
    if (!this.conn) return
    await this.conn`select pg_advisory_unlock_all()`
    this.conn.release()
    this.conn = null
    this.owned.clear()
  }
}

let owner: LaneOwner | null = null
export const setLaneOwner = (o: LaneOwner) => {
  owner = o
}

export class LaneBusy extends Error {}
export class LaneStopped extends Error {}

/** A call the chain refuses before it is sent: its custom error's name and arguments. */
export class Refused extends Error {
  readonly errorName: string
  readonly args: readonly unknown[]
  constructor(errorName: string, args: readonly unknown[]) {
    super(`refused: ${errorName}`)
    this.errorName = errorName
    this.args = args
  }
}

const ERRORS: Abi = [
  billEscrowAbi,
  billAccountAbi,
  billPaymasterAbi,
  allowancesAbi,
  cardHoldsAbi,
  invoicesAbi,
]
  .flat()
  .filter((x) => (x as { type: string }).type === "error") as Abi

function refusalOf(e: unknown): Refused | null {
  if (!(e instanceof BaseError)) return null
  const withData = e.walk((x) => typeof (x as { data?: unknown }).data === "string") as {
    data?: Hex
  } | null
  const data = withData?.data
  if (!data || data.length < 10) return null
  try {
    const d = decodeErrorResult({ abi: ERRORS, data })
    return new Refused(d.errorName, d.args ?? [])
  } catch {
    return new Refused(data.slice(0, 10), [])
  }
}

export type Call = { to: Address; abi: Abi; functionName: string; args?: readonly unknown[] }
export type Sent = {
  hash: Hex
  status: "mined" | "failed"
  receipt: TransactionReceipt
  /** Set when the call was sent knowing the chain refuses it (`meta.mineRefusal`): the refusal it mined. */
  refused?: Refused
}

const queues = new Map<LaneName, Promise<unknown>>()
/** One send at a time per lane in this process. */
function serial<T>(name: LaneName, work: () => Promise<T>): Promise<T> {
  const before = queues.get(name) ?? Promise.resolve()
  const next = before.then(work, work)
  queues.set(
    name,
    next.catch(() => undefined),
  )
  return next
}

/** The sending address of a lane this process holds the key for; a key that isn't the lane's own stops here. */
const addressOf = (name: LaneName) => {
  const from = privateKeyToAccount(env.key(LANES[name])).address
  if (from !== UCHI_ADDRESSES[name]) throw new Error(`${LANES[name]}_KEY is not the ${name} key`)
  return from
}

async function laneRow(db: Db, name: LaneName) {
  await db.insert(lane).values({ name }).onConflictDoNothing()
  const [row] = await db.select().from(lane).where(eq(lane.name, name))
  if (!row) throw new Error(`no lane ${name}`)
  return row
}

/** The larger of two bigints (Math.max takes only numbers). */
const maxOf = (a: bigint, b: bigint) => (a > b ? a : b)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A receipt for any of these hashes (a send and its replacements share a nonce), once confirmed. */
async function confirmedReceipt(hashes: readonly Hex[]): Promise<TransactionReceipt | null> {
  const client = publicClient()
  for (const hash of hashes) {
    const r = await client.getTransactionReceipt({ hash }).catch(() => null)
    if (!r) continue
    const head = await client.getBlockNumber()
    if (head + 1n - r.blockNumber >= BigInt(CHAIN_SEND_CONFIRMATIONS)) return r
    return null
  }
  return null
}

async function broadcast(raw: Hex): Promise<void> {
  try {
    await publicClient().request({ method: "eth_sendRawTransaction", params: [raw] })
  } catch (e) {
    const text = e instanceof Error ? e.message.toLowerCase() : ""
    // the node has it, or a send at this nonce was mined: the saved hashes' receipts decide
    if (
      text.includes("already known") ||
      text.includes("nonce too low") ||
      text.includes("already imported")
    )
      return
    throw e
  }
}

/** Waits out (and if needed replaces) the lane's unfinished sends at one nonce, until one is confirmed. */
async function finishNonce(db: Db, name: LaneName, nonce: bigint): Promise<Sent> {
  const account = privateKeyToAccount(env.key(LANES[name]))
  for (;;) {
    const rows = await db
      .select()
      .from(chainSend)
      .where(and(eq(chainSend.lane, name), eq(chainSend.nonce, nonce)))
      .orderBy(chainSend.createdAt)
    const latest = rows.at(-1)
    if (!latest) throw new Error(`lane ${name} has nothing at nonce ${nonce}`)
    const started = latest.sentAt?.getTime() ?? latest.createdAt.getTime()
    // the receipts are read at least once, even when this nonce is taken up again long after its window (a lane
    // resumed after an outage: its send may have mined meanwhile, and stopping again without looking would be wrong)
    let looked = false
    while (!looked || Date.now() - started < CHAIN_SEND_STUCK_AFTER_MS) {
      looked = true
      const r = await confirmedReceipt(rows.map((x) => x.hash as Hex))
      if (r) {
        const status = r.status === "success" ? "mined" : "failed"
        await db
          .update(chainSend)
          .set({ status: "replaced", endedAt: new Date() })
          .where(and(eq(chainSend.lane, name), eq(chainSend.nonce, nonce)))
        await db
          .update(chainSend)
          .set({ status, minedBlock: r.blockNumber, endedAt: new Date() })
          .where(eq(chainSend.hash, r.transactionHash))
        return { hash: r.transactionHash, status, receipt: r }
      }
      if (latest.status === "signed") {
        await broadcast(latest.raw as Hex)
        await db
          .update(chainSend)
          .set({ status: "sent", sentAt: new Date() })
          .where(eq(chainSend.id, latest.id))
        latest.status = "sent"
      }
      await sleep(1_000)
    }
    // stuck: the same call at the same nonce, 15% dearer, at most three times
    if (latest.bumps >= CHAIN_SEND_MAX_BUMPS) {
      await db.update(lane).set({ stopped: true, updatedAt: new Date() }).where(eq(lane.name, name))
      await raiseAlarm(
        db,
        "lane-stopped",
        `Lane ${name} stopped: nonce ${nonce} unmined after ${latest.bumps} bumps`,
        {
          lane: name,
          nonce: nonce.toString(),
        },
      )
      throw new LaneStopped(name)
    }
    const gasPrice = (latest.gasPrice * (100n + CHAIN_SEND_BUMP_PERCENT)) / 100n
    const raw = await account.signTransaction({
      to: latest.to as Address,
      data: latest.data as Hex,
      gas: latest.gas,
      gasPrice,
      nonce: Number(nonce),
      chainId: AEVUM_CHAIN_ID,
      type: "legacy",
    })
    await db.insert(chainSend).values({
      lane: name,
      nonce,
      purpose: latest.purpose,
      subject: latest.subject,
      to: latest.to,
      data: latest.data,
      gasPrice,
      gas: latest.gas,
      raw,
      hash: keccak256(raw),
      bumps: latest.bumps + 1,
    })
  }
}

/**
 * Sends `call` from the lane's key and waits until it is confirmed. Throws `Refused` if the chain would refuse it
 * (nothing is sent), `LaneBusy` if another process owns the lane, `LaneStopped` if the lane is stopped.
 * With `meta.mineRefusal` (a gas limit), a refused call is sent anyway with that gas, so the refusal is mined as a
 * failed transaction anyone can see: the proof an AI app's allowance refused it (acceptance/S05.md D-S05-7).
 */
export function send(
  db: Db,
  name: LaneName,
  call: Call,
  meta: { purpose: string; subject?: string; mineRefusal?: bigint },
): Promise<Sent> {
  return serial(name, async () => {
    if (!(await owner?.ensure(name))) throw new LaneBusy(name)
    const row = await laneRow(db, name)
    if (row.stopped && !(await resumeIfClear(db, name))) throw new LaneStopped(name)
    const from = addressOf(name)
    // finish whatever this lane left in flight before (a crash, a restart)
    const open = await db
      .select({ nonce: chainSend.nonce })
      .from(chainSend)
      .where(and(eq(chainSend.lane, name), inArray(chainSend.status, ["signed", "sent"])))
      .groupBy(chainSend.nonce)
      .orderBy(chainSend.nonce)
    for (const o of open) await finishNonce(db, name, o.nonce)

    const client = publicClient()
    const data = encodeFunctionData({
      abi: call.abi,
      functionName: call.functionName,
      args: call.args ?? [],
    })
    let gas: bigint
    let refusal: Refused | undefined
    try {
      gas = ((await client.estimateGas({ account: from, to: call.to, data })) * 120n) / 100n
    } catch (e) {
      const refused = refusalOf(e)
      if (!refused) throw e
      if (!meta.mineRefusal) throw refused
      refusal = refused
      gas = meta.mineRefusal
    }
    const pending = BigInt(await client.getTransactionCount({ address: from, blockTag: "pending" }))
    const nonce = maxOf(row.nextNonce ?? 0n, pending)
    const nodePrice = await client.getGasPrice().catch(() => AEVUM_GAS_PRICE_WEI)
    const gasPrice = maxOf(nodePrice, AEVUM_GAS_PRICE_WEI)
    const raw = await privateKeyToAccount(env.key(LANES[name])).signTransaction({
      to: call.to,
      data,
      gas,
      gasPrice,
      nonce: Number(nonce),
      chainId: AEVUM_CHAIN_ID,
      type: "legacy",
    })
    await db.transaction(async (tx) => {
      await tx.insert(chainSend).values({
        lane: name,
        nonce,
        purpose: meta.purpose,
        subject: meta.subject ?? null,
        to: call.to,
        data,
        gasPrice,
        gas,
        raw,
        hash: keccak256(raw),
      })
      await tx
        .update(lane)
        .set({ nextNonce: nonce + 1n, updatedAt: new Date() })
        .where(eq(lane.name, name))
    })
    const sent = await finishNonce(db, name, nonce)
    return refusal ? { ...sent, refused: refusal } : sent
  })
}

/** The lane's key's address (public). */
/** A lane's public address, from config: any process may read it, only the lane's owner holds the key. */
export const laneAddress = (name: LaneName): Address => UCHI_ADDRESSES[name]

/**
 * A lane stopped while Aevum wasn't mining resumes once the chain shows its stuck nonce was used and nothing of its is
 * pending: the stop guards against raising the gas price without end, not against a network that came back (10 Dec:
 * a stall of minutes stopped cardSettler after three bumps, its send mined later, and late card holds waited on it).
 */
async function resumeIfClear(db: Db, name: LaneName): Promise<boolean> {
  const client = publicClient()
  const from = addressOf(name)
  const [latest, pending] = await Promise.all([
    client.getTransactionCount({ address: from, blockTag: "latest" }),
    client.getTransactionCount({ address: from, blockTag: "pending" }),
  ]).catch(() => [0, 1] as const)
  if (pending !== latest) return false
  const open = await db
    .select({ nonce: chainSend.nonce })
    .from(chainSend)
    .where(and(eq(chainSend.lane, name), inArray(chainSend.status, ["signed", "sent"])))
  if (open.some((o) => o.nonce >= BigInt(latest))) return false
  await db.update(lane).set({ stopped: false, updatedAt: new Date() }).where(eq(lane.name, name))
  await db
    .update(alarm)
    .set({ resolvedAt: new Date() })
    .where(
      and(
        eq(alarm.kind, "lane-stopped"),
        isNull(alarm.resolvedAt),
        sql`${alarm.data}->>'lane' = ${name}`,
      ),
    )
  console.log(
    JSON.stringify({
      at: new Date().toISOString(),
      msg: "lane resumed",
      lane: name,
      nonce: latest,
    }),
  )
  return true
}

/** For the alarms: lanes stopped right now. */
export async function stoppedLanes(db: Db): Promise<string[]> {
  const rows = await db.select({ name: lane.name }).from(lane).where(sql`${lane.stopped}`)
  return rows.map((r) => r.name)
}
