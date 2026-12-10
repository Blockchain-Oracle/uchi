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
import {
  agentAllowance,
  autoTopup,
  catalogueService,
  type Db,
  oauthGrant,
  savedBill,
  sticker,
  testFixture,
} from "@uchi/db"
import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm"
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

/** What a saved bill is part of, for its badges (acceptance/S06.md D-S06-9). */
export type BillBadges = {
  /** Its live auto top-up (on, paused or needing you). */
  autoTopupId: string | null
  /** AI apps whose live allowance may pay it. */
  aiApps: { grantId: string; appName: string }[]
  /** A tap sticker that still works. */
  sticker: boolean
}

export async function billBadges(db: Db, accountId: string): Promise<Map<string, BillBadges>> {
  const [autos, allowances, stickers] = await Promise.all([
    db
      .select({ id: autoTopup.id, savedBillId: autoTopup.savedBillId })
      .from(autoTopup)
      .where(
        and(
          eq(autoTopup.accountId, accountId),
          inArray(autoTopup.state, ["active", "signing", "stopping"]),
        ),
      ),
    db
      .select({
        grantId: agentAllowance.grantId,
        bills: agentAllowance.bills,
        appName: oauthGrant.appName,
      })
      .from(agentAllowance)
      .innerJoin(oauthGrant, eq(oauthGrant.id, agentAllowance.grantId))
      .where(
        and(
          eq(agentAllowance.accountId, accountId),
          eq(agentAllowance.state, "active"),
          isNull(oauthGrant.revokedAt),
        ),
      ),
    db
      .select({ savedBillId: sticker.savedBillId })
      .from(sticker)
      .where(and(eq(sticker.accountId, accountId), isNull(sticker.revokedAt))),
  ])
  const out = new Map<string, BillBadges>()
  const of = (id: string) => {
    let b = out.get(id)
    if (!b) {
      b = { autoTopupId: null, aiApps: [], sticker: false }
      out.set(id, b)
    }
    return b
  }
  for (const a of autos) of(a.savedBillId).autoTopupId = a.id
  for (const a of allowances)
    for (const bill of a.bills) {
      const b = of(bill.savedBillId)
      if (!b.aiApps.some((x) => x.grantId === a.grantId))
        b.aiApps.push({ grantId: a.grantId, appName: a.appName })
    }
  for (const s of stickers) if (s.savedBillId) of(s.savedBillId).sticker = true
  return out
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
