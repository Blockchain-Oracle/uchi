/**
 * Airtime abroad (acceptance/S06.md D-S06-17): the catalogue rows and rates its prices come from, the dollars-per-unit
 * rate a quote uses, the Africa's Talking client, and its status callback.
 *
 * Rates kept in `rate` by currency key: "NGN" (naira per dollar, Paycrest), "NGN/GHS" (naira per cedi, VTpass's
 * `variation_rate`), and "KES" etc. (units per dollar, ExchangeRate-API).
 */
import {
  ABROAD_COUNTRIES,
  ABROAD_RATE_STALE_AFTER_MS,
  AIRTIME_ABROAD,
  abroadOf,
} from "@uchi/config"
import { crossRate } from "@uchi/core"
import { attempt, catalogueService, catalogueVariation, type Db, payment, rate } from "@uchi/db"
import {
  AfricasTalkingClient,
  africasTalkingEnvFrom,
  readForeignTopup,
  readUsdRates,
} from "@uchi/providers"
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm"
import { enqueue, QUEUES } from "./jobs.ts"
import { latestRate, rateIsStale, type StoredRate } from "./rates.ts"

/** Rate sources as stored on a quote; the screens name them. */
export const RATE_SOURCE = {
  vtpass: "vtpass+paycrest",
  usd: "exchangerate-api",
} as const

let at: AfricasTalkingClient | null = null
export function africasTalking(): AfricasTalkingClient {
  if (!at) at = new AfricasTalkingClient(africasTalkingEnvFrom(process.env))
  return at
}

async function latestOf(db: Db, currency: string): Promise<StoredRate | null> {
  const [row] = await db
    .select()
    .from(rate)
    .where(eq(rate.currency, currency))
    .orderBy(desc(rate.at))
    .limit(1)
  if (!row) return null
  return {
    rate: { scaled: BigInt(row.scaled), decimals: row.decimals },
    source: row.source,
    at: row.at,
  }
}

/**
 * Units of the country's currency per dollar, as a quote uses it, and whether it's too old to price with. VTpass's
 * countries go through naira: its naira per unit, then our naira rate (the older reading's time is the rate's).
 */
export async function abroadRate(
  db: Db,
  serviceId: string,
  now = Date.now(),
): Promise<{ rate: StoredRate; stale: boolean } | null> {
  const a = abroadOf(serviceId)
  if (!a) return null
  if (a.provider === "vtpass") {
    const [ngn, per] = await Promise.all([latestRate(db), latestOf(db, `NGN/${a.currency}`)])
    if (!ngn || !per) return null
    const older = ngn.at < per.at ? ngn.at : per.at
    return {
      rate: { rate: crossRate(ngn.rate, per.rate), source: RATE_SOURCE.vtpass, at: older },
      stale: rateIsStale(ngn, now) || now - per.at.getTime() > ABROAD_RATE_STALE_AFTER_MS,
    }
  }
  const usd = await latestOf(db, a.currency)
  if (!usd) return null
  return {
    rate: { ...usd, source: RATE_SOURCE.usd },
    stale: now - usd.at.getTime() > ABROAD_RATE_STALE_AFTER_MS,
  }
}

async function upsertService(
  db: Db,
  row: { serviceId: string; minKobo: bigint | null; maxKobo: bigint | null; up: boolean },
) {
  await db
    .insert(catalogueService)
    .values({ ...row, kind: "airtime-abroad", name: row.serviceId })
    .onConflictDoUpdate({
      target: catalogueService.serviceId,
      set: { minKobo: row.minKobo, maxKobo: row.maxKobo, up: row.up, updatedAt: new Date() },
    })
}

/**
 * Hourly, with the catalogue: each country's biller row (its range in hundredths of the local currency), VTpass's
 * flexible top-up code and naira rate per country, and the published dollar rates for Africa's Talking's countries.
 * A VTpass country selling no flexible top-up (Eswatini on 10 Dec) reads unavailable until one comes back.
 */
export async function refreshAbroad(db: Db): Promise<{ services: number; rates: number }> {
  let services = 0
  let rates = 0
  const usdCurrencies: string[] = []
  for (const country of ABROAD_COUNTRIES) {
    const a: (typeof AIRTIME_ABROAD)[typeof country] = AIRTIME_ABROAD[country]
    if (a.provider === "africastalking") {
      usdCurrencies.push(a.currency)
      await upsertService(db, {
        serviceId: a.serviceId,
        minKobo: BigInt(a.min) * 100n,
        maxKobo: BigInt(a.max) * 100n,
        up: true,
      })
      services++
      continue
    }
    const read = await readForeignTopup(a.vtpassOperator, country)
    // no answer: keep what the last answer said (its rate goes stale on its own after a day); never mark it down
    if (read === null) {
      const known = await db
        .select({ id: catalogueService.serviceId })
        .from(catalogueService)
        .where(eq(catalogueService.serviceId, a.serviceId))
      if (known.length > 0) continue
    }
    const topup = read === "none" ? null : read
    const ok = topup !== null && topup.currency === a.currency
    await upsertService(db, {
      serviceId: a.serviceId,
      minKobo: ok ? BigInt(topup.min) * 100n : null,
      maxKobo: ok ? BigInt(topup.max) * 100n : null,
      up: ok,
    })
    services++
    if (!ok) continue
    await db
      .delete(catalogueVariation)
      .where(
        and(
          eq(catalogueVariation.serviceId, a.serviceId),
          sql`${catalogueVariation.code} <> ${topup.code}`,
        ),
      )
    await db
      .insert(catalogueVariation)
      .values({
        serviceId: a.serviceId,
        code: topup.code,
        name: "Any amount",
        kobo: 0n,
        fixed: false,
      })
      .onConflictDoUpdate({
        target: [catalogueVariation.serviceId, catalogueVariation.code],
        set: { fixed: false, updatedAt: new Date() },
      })
    await db.insert(rate).values({
      currency: `NGN/${a.currency}`,
      source: "vtpass",
      scaled: topup.ngnPerUnit.scaled.toString(),
      decimals: topup.ngnPerUnit.decimals,
      at: new Date(),
    })
    rates++
  }
  const usd = await readUsdRates(usdCurrencies)
  for (const [currency, r] of usd?.rates ?? []) {
    await db.insert(rate).values({
      currency,
      source: "exchangerate-api",
      scaled: r.scaled.toString(),
      decimals: r.decimals,
      at: usd?.at ?? new Date(),
    })
    rates++
  }
  return { services, rates }
}

/**
 * Africa's Talking's status callback: kept on the attempt it names, then the payment's fulfilment is woken to settle
 * it. A send whose answer was lost has no id saved, so it is matched by its number among this provider's attempts
 * still waiting (one send per number at a time: the 45 s spacing and Africa's Talking's own duplicate refusal).
 */
export async function atCallback(
  db: Db,
  body: Record<string, unknown>,
): Promise<"settled" | "unknown"> {
  const ref = typeof body.requestId === "string" ? body.requestId : null
  const phone = typeof body.phoneNumber === "string" ? body.phoneNumber.replace(/\D/g, "") : null
  if (!ref) return "unknown"
  const note = {
    status: body.status ?? null,
    value: body.value ?? null,
    description: body.description ?? null,
    at: new Date().toISOString(),
  }
  let [row] = await db
    .update(attempt)
    .set({ callback: note })
    .where(eq(attempt.providerRef, ref))
    .returning({ paymentId: attempt.paymentId })
  if (!row && phone) {
    const waiting = await db
      .select({ id: attempt.id, paymentId: attempt.paymentId, body: attempt.body })
      .from(attempt)
      .innerJoin(payment, eq(payment.id, attempt.paymentId))
      .where(
        and(
          isNull(attempt.providerRef),
          eq(attempt.live, true),
          inArray(payment.status, ["sent", "taking_longer"]),
          inArray(
            payment.serviceId,
            ABROAD_COUNTRIES.map((c) => AIRTIME_ABROAD[c])
              .filter((a) => a.provider === "africastalking")
              .map((a) => a.serviceId),
          ),
        ),
      )
    const match = waiting.find((w) => {
      const r = (w.body as { recipients?: { phoneNumber?: string }[] }).recipients?.[0]
      return r?.phoneNumber?.replace(/\D/g, "") === phone
    })
    if (match) {
      ;[row] = await db
        .update(attempt)
        .set({ callback: note, providerRef: ref })
        .where(eq(attempt.id, match.id))
        .returning({ paymentId: attempt.paymentId })
    }
  }
  if (!row) return "unknown"
  await enqueue(QUEUES.fulfil, { paymentId: row.paymentId }, { singletonKey: row.paymentId })
  return "settled"
}
