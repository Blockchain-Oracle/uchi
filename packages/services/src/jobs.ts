/**
 * Background jobs on pg-boss. The worker owns the queues (creates, schedules, works them); the web only sends, with
 * its own instance that never migrates, supervises or schedules (research/s02-libraries.md §2f).
 */
import { PgBoss } from "pg-boss"

export const QUEUES = {
  /** Buy the bill for a held payment, or ask VTpass about it again. One per payment at a time. */
  fulfil: "fulfil",
  /** Send a starter grant from the treasury. */
  starter: "starter",
  /** Every 15 s: read every open order on chain, reclaim at the deadline, settle sent operations. */
  sweep: "sweep",
  /** Every minute: the naira rate. */
  rates: "rates",
  /** Hourly: the catalogue. */
  catalogue: "catalogue",
  /** Every minute: alarms and the test network's money loop. */
  upkeep: "upkeep",
  /** After a refund or a reclaim, every 10 minutes for a day: did the bill arrive after all? */
  lateCheck: "late-check",
  /** A card purchase: read it back from the issuer and follow it on chain. One per purchase at a time. */
  cardFollow: "card-follow",
  /** Every 15 s: open purchases read back, cards half-made or half-stopped finished, late holds returned. */
  cardSweep: "card-sweep",
  /** The relayer lane's sends: a wallet's pay-link funding, a public take-it-back (S04, Codex #6), an AI app's pay or
   * stop signed with its own key (S05). */
  relay: "relay",
  /** Every 5 s: send the emails that are due (S04 D-S04-11). */
  emails: "emails",
  /** Daily: OAuth requests, dead tokens and registered apps nobody connected. */
  tidy: "tidy",
  /** Every minute: auto top-ups' heads-ups and runs (S06 D-S06-3, D-S06-4). */
  auto: "auto",
  /** Every 5 s: notices not yet pushed go to the account's browsers (S06 D-S06-15). */
  push: "push",
  /** An operator's money action, approved with a fresh passkey: a refund now or after delivery (S07 D-S07-7). */
  ops: "ops",
} as const
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES]

let sender: PgBoss | null = null
let starting: Promise<PgBoss> | null = null

/** The worker hands its own instance over, so sends from shared code go through it. */
export function useBoss(boss: PgBoss): void {
  sender = boss
}

/** The web's sending instance, started on first use. */
async function boss(): Promise<PgBoss> {
  if (sender) return sender
  if (!starting) {
    starting = (async () => {
      const b = new PgBoss({
        connectionString: process.env.DATABASE_URL,
        schema: "pgboss",
        max: 3,
        supervise: false,
        schedule: false,
        migrate: false,
        application_name: "uchi-web-jobs",
      })
      b.on("error", (e) => console.error("jobs", e instanceof Error ? e.message : e))
      await b.start()
      sender = b
      return b
    })()
  }
  return starting
}

export async function enqueue(
  name: QueueName,
  data: Record<string, unknown>,
  opts: { singletonKey?: string; startAfterMs?: number } = {},
): Promise<string | null> {
  const b = await boss()
  return b.send(name, data, {
    ...(opts.singletonKey ? { singletonKey: opts.singletonKey } : {}),
    ...(opts.startAfterMs ? { startAfter: new Date(Date.now() + opts.startAfterMs) } : {}),
  })
}
