/**
 * Live updates: whoever changes a payment or an account sends `NOTIFY uchi` with the topic and the new version, in the
 * same transaction, so the web's one LISTEN connection per process hears it only once it is committed.
 */
import { sql } from "drizzle-orm"

export const CHANNEL = "uchi"

export const topics = {
  payment: (id: string) => `payment:${id}`,
  account: (accountId: string) => `account:${accountId}`,
  link: (id: string) => `link:${id}`,
  invoice: (id: string) => `invoice:${id}`,
}

type Executor = { execute: (q: ReturnType<typeof sql>) => Promise<unknown> }

export async function notify(tx: Executor, topic: string, version = 0): Promise<void> {
  await tx.execute(sql`select pg_notify(${CHANNEL}, ${JSON.stringify({ topic, version })})`)
}
