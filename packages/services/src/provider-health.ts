import { PROVIDER_DOWN_READ_MS, TEST_NUMBERS } from "@uchi/config"
import { alarm, type Db } from "@uchi/db"
import { vtpassFailed } from "@uchi/providers"
import { and, desc, eq, isNull } from "drizzle-orm"
import { raiseAlarm, resolveAlarm } from "./alarms.ts"
import { vtpass } from "./vtpass.ts"

/**
 * VTpass's own system (S07, from the walk on 10 Dec): its sandbox can answer every call with 083 "SYSTEM ERROR",
 * whatever the biller or number. The worker's minute upkeep asks it once, a name check on its own test meter, and
 * keeps one alarm open while it fails. While that alarm is open nothing new is quoted through VTpass, the name check
 * and Pay say it is VTpass and not the biller, and /status shows since when. Its own answer clears it.
 */
export const VTPASS_DOWN = "vtpass-down"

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
  downCache = null
}

let downCache: { at: number; value: { since: Date } | null } | null = null

/** Whether VTpass's system is failing now, and since when (the open alarm); read at most every few seconds. */
export async function vtpassDown(db: Db): Promise<{ since: Date } | null> {
  if (downCache && Date.now() - downCache.at < PROVIDER_DOWN_READ_MS) return downCache.value
  const [open] = await db
    .select({ at: alarm.createdAt })
    .from(alarm)
    .where(and(eq(alarm.kind, VTPASS_DOWN), isNull(alarm.resolvedAt)))
    .orderBy(desc(alarm.createdAt))
    .limit(1)
  const value = open ? { since: open.at } : null
  downCache = { at: Date.now(), value }
  return value
}
