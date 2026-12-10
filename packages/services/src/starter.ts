/**
 * Starter test dollars (acceptance/S02.md D-S02-4): one grant per account and per passkey, reserved against the
 * treasury's balance on chain in one locked transaction, sent by the worker from the treasury's lane, and shown
 * as confirmed only once the transfer is mined. An account that found the pool empty gets its grant later, the
 * first time it is seen after the treasury is refilled.
 */
import { addresses } from "@uchi/chain"
import { STARTER_USD, UCHI_ADDRESSES } from "@uchi/config"
import { type Db, starterGrant } from "@uchi/db"
import { eq, inArray, sql } from "drizzle-orm"
import { type Address, erc20Abi } from "viem"
import { balanceOf } from "./chain.ts"
import { enqueue, QUEUES } from "./jobs.ts"
import { send } from "./lanes.ts"
import { notify, topics } from "./notify.ts"

export type StarterState = "pending" | "confirmed" | "empty"

const STARTER_LOCK = 7_204_455_002

let poolCache: { at: number; value: bigint } | null = null
async function treasuryBalance(): Promise<bigint> {
  if (poolCache && Date.now() - poolCache.at < 10_000) return poolCache.value
  const value = await balanceOf(UCHI_ADDRESSES.treasury as Address)
  poolCache = { at: Date.now(), value }
  return value
}

/**
 * Whether a new account would get its grant now: the treasury, less the grants still being sent, covers one more.
 * Pages promise starter dollars only while this holds; an unreadable chain counts as no.
 */
export async function starterOpen(db: Db): Promise<boolean> {
  try {
    const balance = await treasuryBalance()
    const [owed] = await db
      .select({ sum: sql<string>`coalesce(sum(${starterGrant.usd}), 0)` })
      .from(starterGrant)
      .where(inArray(starterGrant.status, ["reserved", "sending"]))
    return balance - BigInt(owed?.sum ?? "0") >= STARTER_USD
  } catch {
    return false
  }
}

/** Reserves the account's grant if it has none and the pool can cover it. */
export async function ensureStarter(
  db: Db,
  accountId: string,
  credentialId: string,
): Promise<StarterState> {
  const [have] = await db.select().from(starterGrant).where(eq(starterGrant.accountId, accountId))
  if (have) return stateOf(have.status)
  const balance = await treasuryBalance()
  const grantId = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${STARTER_LOCK})`)
    const [again] = await tx
      .select({ id: starterGrant.id })
      .from(starterGrant)
      .where(
        sql`${starterGrant.accountId} = ${accountId} or ${starterGrant.credentialId} = ${credentialId}`,
      )
    if (again) return again.id
    const [owed] = await tx
      .select({ sum: sql<string>`coalesce(sum(${starterGrant.usd}), 0)` })
      .from(starterGrant)
      .where(inArray(starterGrant.status, ["reserved", "sending"]))
    if (balance - BigInt(owed?.sum ?? "0") < STARTER_USD) return null
    const [row] = await tx
      .insert(starterGrant)
      .values({ accountId, credentialId, usd: STARTER_USD })
      .returning({ id: starterGrant.id })
    return row?.id ?? null
  })
  if (!grantId) return "empty"
  await enqueue(QUEUES.starter, { grantId }, { singletonKey: grantId })
  return "pending"
}

const stateOf = (s: "reserved" | "sending" | "confirmed" | "failed"): StarterState =>
  s === "confirmed" ? "confirmed" : s === "failed" ? "empty" : "pending"

export async function starterState(db: Db, accountId: string): Promise<StarterState | "none"> {
  const [g] = await db
    .select({ status: starterGrant.status })
    .from(starterGrant)
    .where(eq(starterGrant.accountId, accountId))
  return g ? stateOf(g.status) : "none"
}

/** Worker: sends a reserved grant from the treasury and confirms it once mined. */
export async function sendStarter(
  db: Db,
  grantId: string,
  to: (accountId: string) => Promise<Address>,
) {
  const [g] = await db.select().from(starterGrant).where(eq(starterGrant.id, grantId))
  if (!g || g.status === "confirmed" || g.status === "failed") return
  await db.update(starterGrant).set({ status: "sending" }).where(eq(starterGrant.id, grantId))
  const recipient = await to(g.accountId)
  const sent = await send(
    db,
    "treasury",
    { to: addresses.tusd8, abi: erc20Abi, functionName: "transfer", args: [recipient, g.usd] },
    { purpose: "starter", subject: grantId },
  )
  await db.transaction(async (tx) => {
    await tx
      .update(starterGrant)
      .set(
        sent.status === "mined"
          ? { status: "confirmed", confirmedAt: new Date() }
          : { status: "reserved" },
      )
      .where(eq(starterGrant.id, grantId))
    await notify(tx, topics.account(g.accountId))
  })
  if (sent.status !== "mined") throw new Error(`starter ${grantId}: transfer failed on chain`)
}
