import { PROVIDER_DOWN_READ_MS, PROVIDERS_ON, TEST_NUMBERS } from "@uchi/config"
import { alarm, type Db } from "@uchi/db"
import { vtpassFailed } from "@uchi/providers"
import { and, desc, eq, isNull } from "drizzle-orm"
import { raiseAlarm, resolveAlarm } from "./alarms.ts"
import { paybeta } from "./paybeta.ts"
import { vtpass } from "./vtpass.ts"

/**
 * A bills provider's own system (S07, from the walk on 10 Dec): VTpass's sandbox answered every call with 083 "SYSTEM
 * ERROR", whatever the biller or number. The worker's minute upkeep asks each provider once, a name check on its own
 * test meter, and keeps one alarm open while it fails. While that alarm is open nothing new is quoted through that
 * provider, the name check and Pay say it is the provider and not the biller, and /status shows since when. Its own
 * answer clears it. Paybeta (from 10 Dec) sells electricity and airtime, so those go on while VTpass is down.
 */
export const VTPASS_DOWN = "vtpass-down"
export const PAYBETA_DOWN = "paybeta-down"
export type BillsProvider = "VTpass" | "Paybeta"
const ALARM: Record<BillsProvider, string> = { VTpass: VTPASS_DOWN, Paybeta: PAYBETA_DOWN }

export async function probeVtpass(db: Db): Promise<void> {
  const answer = await vtpass()
    .verify({
      serviceID: "ikeja-electric",
      billersCode: TEST_NUMBERS.meterPrepaid,
      type: "prepaid",
    })
    .catch(() => null)
  // no answer at all (a timeout) says nothing new: keep what we knew
  if (!answer) return
  if (vtpassFailed(answer))
    await raiseAlarm(
      db,
      VTPASS_DOWN,
      `VTpass's test system answered ${answer.status} ${String((answer.body as { code?: unknown } | null)?.code ?? "")} to a name check on its own test meter`,
    )
  else await resolveAlarm(db, VTPASS_DOWN)
  downCache.delete("VTpass")
}

/** Paybeta's: a meter check on its test meter; only its own 5xx counts (a 422 is an answer about the meter). */
export async function probePaybeta(db: Db): Promise<void> {
  if (!PROVIDERS_ON.paybeta) return
  const answer = await paybeta()
    .validateMeter({
      service: "ikeja-electric",
      meterNumber: TEST_NUMBERS.meterPrepaid,
      meterType: "prepaid",
    })
    .catch(() => null)
  if (!answer) return
  if (answer.status >= 500)
    await raiseAlarm(
      db,
      PAYBETA_DOWN,
      `Paybeta's test system answered ${answer.status} to a meter check on its own test meter`,
    )
  else await resolveAlarm(db, PAYBETA_DOWN)
  downCache.delete("Paybeta")
}

const downCache = new Map<BillsProvider, { at: number; value: { since: Date } | null }>()

/** Whether a provider's system is failing now, and since when (the open alarm); read at most every few seconds. */
export async function providerDown(
  db: Db,
  provider: BillsProvider,
): Promise<{ since: Date } | null> {
  const cached = downCache.get(provider)
  if (cached && Date.now() - cached.at < PROVIDER_DOWN_READ_MS) return cached.value
  const [open] = await db
    .select({ at: alarm.createdAt })
    .from(alarm)
    .where(and(eq(alarm.kind, ALARM[provider]), isNull(alarm.resolvedAt)))
    .orderBy(desc(alarm.createdAt))
    .limit(1)
  const value = open ? { since: open.at } : null
  downCache.set(provider, { at: Date.now(), value })
  return value
}

export const vtpassDown = (db: Db) => providerDown(db, "VTpass")
