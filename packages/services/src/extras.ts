/**
 * "Try a test meter" (acceptance/S02.md D-S02-17): one DisCo's test meter held for one visitor at a time, the free
 * one paid least recently, so people arriving together never share VTpass's duplicate window. And saved bills
 * (D-S02-26): "My meter", kept on the account for a one-press pay next time.
 */
import {
  STARTER_USD,
  TEST_FIXTURE_HOLD_MS,
  TEST_METER_KOBO,
  TEST_NUMBERS_WITHOUT_NAME_CHECK,
} from "@uchi/config"
import { usdForKobo } from "@uchi/core"
import { catalogueService, type Db, savedBill, testFixture } from "@uchi/db"
import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm"
import { checkNumber, hasNameCheck } from "./name-check.ts"
import { latestRate } from "./rates.ts"

export type TestMeter = { serviceId: string; number: string; meterType: string; kobo: string }

export async function reserveTestMeter(db: Db, now = Date.now()): Promise<TestMeter | null> {
  const rate = await latestRate(db)
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ f: testFixture, min: catalogueService.minKobo })
      .from(testFixture)
      .innerJoin(catalogueService, eq(catalogueService.serviceId, testFixture.serviceId))
      .where(
        and(
          or(isNull(testFixture.reservedUntil), lt(testFixture.reservedUntil, new Date(now))),
          eq(catalogueService.on, true),
          eq(catalogueService.up, true),
        ),
      )
      .orderBy(sql`${testFixture.lastPaidAt} asc nulls first`)
      .for("update", { skipLocked: true })
    for (const { f, min } of rows) {
      const kobo = min !== null && min > TEST_METER_KOBO ? min : TEST_METER_KOBO
      // only meters whose amount fits one starter grant
      if (rate && usdForKobo(kobo, rate.rate) > STARTER_USD) continue
      await tx
        .update(testFixture)
        .set({ reservedUntil: new Date(now + TEST_FIXTURE_HOLD_MS) })
        .where(eq(testFixture.serviceId, f.serviceId))
      return {
        serviceId: f.serviceId,
        number: f.number,
        meterType: f.meterType,
        kobo: kobo.toString(),
      }
    }
    return null
  })
}

export async function savedBills(db: Db, accountId: string) {
  return db
    .select()
    .from(savedBill)
    .where(eq(savedBill.accountId, accountId))
    .orderBy(desc(savedBill.createdAt))
}

export async function saveBill(
  db: Db,
  accountId: string,
  b: {
    label: string
    kind: string
    serviceId: string
    number: string
    variant: string | null
    verifiedName: string | null
  },
) {
  // the name a saved bill carries is the biller's, read here, never the page's (S05 Codex #4: an AI app's
  // allowance and its quotes trust this name)
  let verifiedName: string | null = null
  if (hasNameCheck(b.serviceId) && !TEST_NUMBERS_WITHOUT_NAME_CHECK.includes(b.number)) {
    const r = await checkNumber(db, {
      serviceId: b.serviceId,
      number: b.number,
      variant: b.variant ?? undefined,
    })
    if (r.kind === "not_found") return null
    verifiedName = r.kind === "found" ? r.name : null
  }
  const [row] = await db
    .insert(savedBill)
    .values({ accountId, ...b, verifiedName })
    .onConflictDoUpdate({
      target: [savedBill.accountId, savedBill.serviceId, savedBill.number],
      set: { label: b.label, variant: b.variant, verifiedName },
    })
    .returning()
  return row ?? null
}
