/**
 * Uchi's worker: buys bills, asks VTpass again, releases and refunds, reclaims at the deadline, sends starter
 * grants, reads rates and the catalogue, and raises alarms. Deploy order: worker (it migrates) → indexer → web.
 * Never run it locally while the deployed one runs: they share keys and nonces.
 */
import { createServer } from "node:http"
import { TEST_METER_DISCOS, TEST_NUMBERS } from "@uchi/config"
import { account, catalogueService, makeDb, testFixture } from "@uchi/db"
import { MIGRATIONS_FOLDER, migrateApp } from "@uchi/db/migrate"
import {
  autoTick,
  closeAtIssuer,
  dropStaleCards,
  followPurchase,
  fulfil,
  LANES,
  type LaneName,
  LaneOwner,
  lateCheck,
  moneyInNotices,
  need,
  openAtIssuer,
  openPurchases,
  purchaseNotices,
  purgeOAuth,
  QUEUES,
  queueCardEnding,
  queueSoonNotices,
  type RelayJob,
  refreshAbroad,
  refreshCatalogue,
  refreshRate,
  relay,
  runOpsMoney,
  sendDueEmails,
  sendDuePushes,
  sendDueReminders,
  sendStarter,
  setLaneOwner,
  staleCards,
  sweep,
  upkeep,
  useBoss,
} from "@uchi/services"
import { sql as dsql, eq } from "drizzle-orm"
import { PgBoss } from "pg-boss"
import type { Address } from "viem"

/** Every lane but the card's relayers (the gateway's). The relayer sends wallets' pay-link fundings (S04). */
const WORKER_LANES: LaneName[] = [
  "fulfiller",
  "refunder",
  "treasury",
  "settlement",
  "relayer",
  "cardSettler",
]
const log = (msg: string, extra: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), msg, ...extra }))
const fail = (msg: string, e: unknown) =>
  console.error(
    JSON.stringify({
      at: new Date().toISOString(),
      msg,
      error: e instanceof Error ? e.message : String(e),
    }),
  )

const url = need("DATABASE_URL")
// every key this process sends with must be there before anything starts
for (const name of WORKER_LANES) need(`${LANES[name]}_KEY`)
need("SECRETS_KEY")

await migrateApp(url, MIGRATIONS_FOLDER)
const { sql, db } = makeDb(url, { max: 10, applicationName: "uchi-worker" })

const boss = new PgBoss({
  connectionString: url,
  schema: "pgboss",
  max: 10,
  application_name: "uchi-worker-jobs",
})
boss.on("error", (e) => fail("jobs", e))
await boss.start()
useBoss(boss)

const stately = { policy: "stately" as const }
await boss.createQueue(QUEUES.fulfil, {
  ...stately,
  retryLimit: 8,
  retryDelay: 5,
  retryBackoff: true,
  expireInSeconds: 600,
})
await boss.createQueue(QUEUES.starter, {
  ...stately,
  retryLimit: 10,
  retryDelay: 15,
  retryBackoff: true,
  expireInSeconds: 600,
})
await boss.createQueue(QUEUES.relay, {
  ...stately,
  retryLimit: 6,
  retryDelay: 3,
  retryBackoff: true,
  expireInSeconds: 300,
})
await boss.createQueue(QUEUES.lateCheck, {
  ...stately,
  retryLimit: 3,
  retryDelay: 60,
  expireInSeconds: 120,
})
await boss.createQueue(QUEUES.sweep, {
  ...stately,
  retryLimit: 0,
  expireInSeconds: 300,
  deleteAfterSeconds: 3600,
})
await boss.createQueue(QUEUES.rates, {
  ...stately,
  retryLimit: 0,
  expireInSeconds: 60,
  deleteAfterSeconds: 3600,
})
await boss.createQueue(QUEUES.upkeep, {
  ...stately,
  retryLimit: 0,
  expireInSeconds: 300,
  deleteAfterSeconds: 3600,
})
await boss.createQueue(QUEUES.cardFollow, {
  ...stately,
  retryLimit: 8,
  retryDelay: 5,
  retryBackoff: true,
  expireInSeconds: 300,
})
await boss.createQueue(QUEUES.cardSweep, {
  ...stately,
  retryLimit: 0,
  expireInSeconds: 120,
  deleteAfterSeconds: 3600,
})
await boss.createQueue(QUEUES.emails, {
  ...stately,
  retryLimit: 0,
  expireInSeconds: 120,
  deleteAfterSeconds: 3600,
})
await boss.createQueue(QUEUES.catalogue, {
  ...stately,
  retryLimit: 2,
  expireInSeconds: 600,
  deleteAfterSeconds: 86_400,
})

await boss.schedule(QUEUES.sweep, "*/15 * * * * *", null, { precision: "second", key: "sweep" })
await boss.schedule(QUEUES.rates, "* * * * *", null, { key: "rates" })
await boss.schedule(QUEUES.cardSweep, "*/15 * * * * *", null, {
  precision: "second",
  key: "card-sweep",
})
await boss.schedule(QUEUES.upkeep, "* * * * *", null, { key: "upkeep" })
await boss.schedule(QUEUES.emails, "*/5 * * * * *", null, { precision: "second", key: "emails" })
await boss.createQueue(QUEUES.tidy, {
  ...stately,
  retryLimit: 2,
  expireInSeconds: 600,
  deleteAfterSeconds: 86_400,
})

await boss.createQueue(QUEUES.auto, {
  ...stately,
  retryLimit: 0,
  expireInSeconds: 120,
  deleteAfterSeconds: 3600,
})
await boss.createQueue(QUEUES.push, {
  ...stately,
  retryLimit: 0,
  expireInSeconds: 60,
  deleteAfterSeconds: 600,
})
// an operator's refund (S07): retried while its lane is busy, never twice once done (the row says so)
await boss.createQueue(QUEUES.ops, {
  ...stately,
  retryLimit: 5,
  retryDelay: 10,
  expireInSeconds: 300,
})
await boss.schedule(QUEUES.auto, "* * * * *", null, { key: "auto" })
await boss.schedule(QUEUES.push, "*/5 * * * * *", null, { precision: "second", key: "push" })
await boss.schedule(QUEUES.catalogue, "7 * * * *", null, { key: "catalogue" })
await boss.schedule(QUEUES.tidy, "17 2 * * *", null, { key: "tidy" })

// lanes: owned through advisory locks; a deploy's old container may hold them for a few seconds
const owner = new LaneOwner(sql)
setLaneOwner(owner)
const claim = async () => {
  const owned = await owner.claim(WORKER_LANES).catch((e) => {
    fail("lanes", e)
    return [] as LaneName[]
  })
  return owned
}
log("lanes", { owned: await claim() })
const reclaimLanes = setInterval(async () => {
  if (WORKER_LANES.every((l) => owner.owns(l))) return
  log("lanes", { owned: await claim() })
}, 10_000)

// first run: the catalogue, the rate, and the test meters' rows
const [anyService] = await db
  .select({ id: catalogueService.serviceId })
  .from(catalogueService)
  .limit(1)
if (!anyService) log("catalogue", await refreshCatalogue(db))
await refreshRate(db).catch((e) => fail("rates", e))
// airtime abroad: its billers' rows and rates (VTpass's naira per unit, the published dollar rates)
await refreshAbroad(db)
  .then((r) => log("abroad", r))
  .catch((e) => fail("abroad", e))
for (const serviceId of TEST_METER_DISCOS) {
  await db
    .insert(testFixture)
    .values({ serviceId, number: TEST_NUMBERS.meterPrepaid, meterType: "prepaid" })
    .onConflictDoNothing()
}

let lastSweep = 0
const addressOf = async (accountId: string) => {
  const [a] = await db
    .select({ address: account.address })
    .from(account)
    .where(eq(account.id, accountId))
  if (!a) throw new Error(`no account ${accountId}`)
  return a.address as Address
}

type PaymentJob = { paymentId: string }
await boss.work<PaymentJob>(
  QUEUES.fulfil,
  { localConcurrency: 8, pollingIntervalSeconds: 0.5 },
  async ([job]) => {
    if (!job) return
    const next = await fulfil(db, job.data.paymentId)
    if (next) {
      await boss.send(QUEUES.fulfil, job.data, {
        singletonKey: job.data.paymentId,
        startAfter: new Date(Date.now() + next.afterMs),
      })
    }
  },
)
await boss.work<PaymentJob>(QUEUES.lateCheck, { localConcurrency: 2 }, async ([job]) => {
  if (!job) return
  const next = await lateCheck(db, job.data.paymentId)
  if (next) {
    await boss.send(QUEUES.lateCheck, job.data, {
      singletonKey: job.data.paymentId,
      startAfter: new Date(Date.now() + next.afterMs),
    })
  }
})
await boss.work<{ grantId: string }>(
  QUEUES.starter,
  { localConcurrency: 2, pollingIntervalSeconds: 0.5 },
  async ([job]) => {
    if (job) await sendStarter(db, job.data.grantId, addressOf)
  },
)
await boss.work<RelayJob>(
  QUEUES.relay,
  { localConcurrency: 2, pollingIntervalSeconds: 0.5 },
  async ([job]) => {
    if (job) await relay(db, job.data)
  },
)
await boss.work(QUEUES.sweep, { pollingIntervalSeconds: 1 }, async () => {
  await sweep(db)
  lastSweep = Date.now()
})
type PurchaseJob = { purchaseId: string }
await boss.work<PurchaseJob>(
  QUEUES.cardFollow,
  { localConcurrency: 4, pollingIntervalSeconds: 0.5 },
  async ([job]) => {
    if (!job) return
    // a failure is retried by the queue; it's logged so a stuck give-back is seen, not just retried
    const next = await followPurchase(db, job.data.purchaseId).catch((e: unknown) => {
      console.error(
        JSON.stringify({
          at: new Date().toISOString(),
          msg: "card follow failed",
          purchase: job.data.purchaseId,
          error: e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 200) : "unknown",
        }),
      )
      throw e
    })
    if (next.afterMs !== null) {
      await boss.send(QUEUES.cardFollow, job.data, {
        singletonKey: job.data.purchaseId,
        startAfter: new Date(Date.now() + next.afterMs),
      })
    }
  },
)
await boss.work(QUEUES.cardSweep, { pollingIntervalSeconds: 1 }, async () => {
  // every purchase still moving is followed; cards half-made or half-stopped are finished at the issuer
  for (const purchaseId of await openPurchases(db)) {
    await boss.send(QUEUES.cardFollow, { purchaseId }, { singletonKey: purchaseId })
  }
  for (const c of await staleCards(db)) {
    if (c.state === "making" && c.approveTx) await openAtIssuer(db, c.id)
    if (c.state === "stopping") await closeAtIssuer(db, c.id)
  }
  await dropStaleCards(db)
})
await boss.work(QUEUES.rates, async () => {
  await refreshRate(db)
})
await boss.work(QUEUES.upkeep, async () => {
  await upkeep(db)
  await queueCardEnding(db)
})
await boss.work(QUEUES.emails, { pollingIntervalSeconds: 1 }, async () => {
  const sent = await sendDueEmails(db)
  if (sent) log("emails", { sent })
})
await boss.work(QUEUES.auto, async () => {
  const started = await autoTick(db)
  if (started) log("auto", { started })
  await queueSoonNotices(db)
  // invoice reminders that are due (S06b D-S06b-9): each re-checked on Aevum before it is queued
  const reminded = await sendDueReminders(db).catch((e) => {
    fail("invoice reminders", e)
    return 0
  })
  if (reminded) log("invoice reminders", { reminded })
})
await boss.work(QUEUES.push, { pollingIntervalSeconds: 1 }, async () => {
  await purchaseNotices(db).catch((e) => console.error("purchase notices", e))
  await moneyInNotices(db).catch((e) => console.error("money in notices", e))
  const pushed = await sendDuePushes(db)
  if (pushed) log("push", { pushed })
})
type OpsJob = { id: string }
await boss.work<OpsJob>(QUEUES.ops, { pollingIntervalSeconds: 1 }, async ([job]) => {
  if (!job) return
  await runOpsMoney(db, job.data.id)
  log("ops", { id: job.data.id })
})
await boss.work(QUEUES.tidy, async () => {
  await purgeOAuth(db)
})
await boss.work(QUEUES.catalogue, async () => {
  log("catalogue", await refreshCatalogue(db))
  log("abroad", await refreshAbroad(db))
})

// health for Coolify: the database answers and a sweep ran in the last minute
const port = Number(process.env.PORT ?? 3400)
const server = createServer(async (req, res) => {
  if (req.url !== "/health") {
    res.writeHead(404).end()
    return
  }
  const dbOk = await db
    .execute(dsql`select 1`)
    .then(() => true)
    .catch(() => false)
  const sweeping = Date.now() - lastSweep < 60_000 || process.uptime() < 90
  const body = JSON.stringify({
    ok: dbOk && sweeping,
    lanes: WORKER_LANES.filter((l) => owner.owns(l)),
    lastSweep: lastSweep ? new Date(lastSweep).toISOString() : null,
    commit: process.env.SOURCE_COMMIT ?? "unknown",
  })
  res.writeHead(dbOk && sweeping ? 200 : 503, { "content-type": "application/json" }).end(body)
})
server.listen(port, () => log("worker up", { port }))

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    log("stopping", { signal })
    clearInterval(reclaimLanes)
    server.close()
    await boss.stop({ graceful: true, timeout: 25_000 }).catch((e) => fail("stop", e))
    await owner.release().catch(() => undefined)
    await sql.end({ timeout: 5 })
    process.exit(0)
  })
}
