/** The naira rate: read from Paycrest every minute by the worker, stored with its source and time. */
import { RATE_STALE_AFTER_MS } from "@uchi/config"
import type { Rate } from "@uchi/core"
import { type Db, rate } from "@uchi/db"
import { readNgnRate } from "@uchi/providers"
import { desc, eq } from "drizzle-orm"

export type StoredRate = { rate: Rate; source: string; at: Date }

export async function refreshRate(db: Db): Promise<StoredRate | null> {
  const r = await readNgnRate()
  if (!r) return null
  await db.insert(rate).values({
    currency: "NGN",
    source: r.source,
    scaled: r.rate.scaled.toString(),
    decimals: r.rate.decimals,
    at: r.at,
  })
  return r
}

export async function latestRate(db: Db): Promise<StoredRate | null> {
  const [row] = await db
    .select()
    .from(rate)
    .where(eq(rate.currency, "NGN"))
    .orderBy(desc(rate.at))
    .limit(1)
  if (!row) return null
  return {
    rate: { scaled: BigInt(row.scaled), decimals: row.decimals },
    source: row.source,
    at: row.at,
  }
}

export const rateIsStale = (r: StoredRate | null, now = Date.now()) =>
  !r || now - r.at.getTime() > RATE_STALE_AFTER_MS
