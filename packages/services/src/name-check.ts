/**
 * Whose meter, smartcard or JAMB profile it is, before anyone pays: asked of the biller's provider (Paybeta for meters
 * from 10 Dec, VTpass for the rest) at most once per 30 s for the
 * same number (shared by every viewer), and kept so the quote binds the name that was shown.
 */
import type { NameCheckAnswer } from "@uchi/api"
import {
  NAME_CHECK_DEDUPE_MS,
  NIGERIA_BILLERS,
  ngBillVia,
  TEST_NUMBERS_WITHOUT_NAME_CHECK,
} from "@uchi/config"
import { type Db, nameCheck } from "@uchi/db"
import { tMaybe } from "@uchi/i18n"
import { type NameCheck, nameCheckOf, paybetaNameCheckOf } from "@uchi/providers"
import { and, desc, eq, gt } from "drizzle-orm"
import { paybeta } from "./paybeta.ts"
import { vtpass } from "./vtpass.ts"

const METERS = new Set<string>(NIGERIA_BILLERS.electricity)

/** Whose system answers this biller's name check now, for the words people see ("VTpass" or "Paybeta"). */
export const nameCheckProvider = (serviceId: string): string =>
  METERS.has(serviceId) && ngBillVia("electricity") === "paybeta" ? "Paybeta" : "VTpass"

/** Does this biller's name check come from Paybeta's sandbox, whose holders are invented per call? */
const sandboxNames = (serviceId: string) =>
  METERS.has(serviceId) &&
  ngBillVia("electricity") === "paybeta" &&
  paybeta().config.env === "sandbox"

/**
 * One name check, from whoever checks this biller now. Paybeta's sandbox gives its test meters a random
 * `minimumAmount` (₦4,318.90 on one that bought ₦1,100), so there the minimum is Paybeta's own floor alone.
 */
async function askProvider(q: { serviceId: string; number: string; variant?: string | undefined }) {
  if (METERS.has(q.serviceId) && ngBillVia("electricity") === "paybeta") {
    const meterType = q.variant === "postpaid" ? "postpaid" : "prepaid"
    const r = paybetaNameCheckOf(
      await paybeta().validateMeter({ service: q.serviceId, meterNumber: q.number, meterType }),
    )
    return r.kind === "found" && paybeta().config.env === "sandbox"
      ? { ...r, minimumKobo: null }
      : r
  }
  return nameCheckOf(
    await vtpass().verify({
      serviceID: q.serviceId,
      billersCode: q.number,
      ...(q.variant ? { type: q.variant } : {}),
    }),
  )
}

const CHECKED = new Set<string>([
  ...NIGERIA_BILLERS.electricity,
  "dstv",
  "gotv",
  "startimes",
  "jamb",
])

/** Does this biller have a name check at all? (Airtime, data, Showmax and WAEC have none.) */
export const hasNameCheck = (serviceId: string) => CHECKED.has(serviceId)

type Stored = NameCheck & { id: string }
const inFlight = new Map<string, Promise<Stored>>()

const json = (r: NameCheck) =>
  JSON.parse(JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v)))
const revive = (r: Record<string, unknown>): NameCheck => {
  if (r.kind !== "found") return r as NameCheck
  const big = (v: unknown) => (typeof v === "string" ? BigInt(v) : null)
  return {
    ...(r as Extract<NameCheck, { kind: "found" }>),
    owesKobo: big(r.owesKobo),
    minimumKobo: big(r.minimumKobo),
    renewalKobo: big(r.renewalKobo),
  }
}

/** The stored check for this number, made now or reused from the last 30 s. */
export async function checkNumber(
  db: Db,
  q: { serviceId: string; number: string; variant?: string | undefined },
): Promise<Stored> {
  const variant = q.variant ?? ""
  const key = `${q.serviceId}|${q.number}|${variant}`
  const pending = inFlight.get(key)
  if (pending) return pending
  const work = (async () => {
    // Paybeta's sandbox names a meter's holder anew on every check (11 Dec: three checks of its test meter, three
    // different people). There its last answer for a number is reused, so the holder a payer confirmed is the one
    // the worker, saved bills, stickers and links find again; a live biller's record is asked every 30 s as before
    const since = sandboxNames(q.serviceId)
      ? new Date(0)
      : new Date(Date.now() - NAME_CHECK_DEDUPE_MS)
    const [recent] = await db
      .select()
      .from(nameCheck)
      .where(
        and(
          eq(nameCheck.serviceId, q.serviceId),
          eq(nameCheck.number, q.number),
          eq(nameCheck.variant, variant),
          gt(nameCheck.checkedAt, since),
        ),
      )
      .orderBy(desc(nameCheck.checkedAt))
      .limit(1)
    // a "couldn't check" (ours or VTpass's own failure) is never reused: the next press asks again
    const was = (recent?.result as { kind?: string } | undefined)?.kind
    if (recent && was !== "unavailable" && was !== "provider-down") {
      return { ...revive(recent.result as Record<string, unknown>), id: recent.id }
    }
    const asked = Date.now()
    const result = await askProvider(q)
    const ms = Date.now() - asked
    const [row] = await db
      .insert(nameCheck)
      .values({
        ms,
        serviceId: q.serviceId,
        number: q.number,
        variant,
        result: json(result),
      })
      .returning({ id: nameCheck.id })
    return { ...result, id: row?.id ?? "" }
  })()
  inFlight.set(key, work)
  try {
    return await work
  } finally {
    inFlight.delete(key)
  }
}

/** The answer the app shows for a number. */
export async function nameCheckAnswer(
  db: Db,
  q: { serviceId: string; number: string; variant?: string | undefined },
): Promise<NameCheckAnswer> {
  if (TEST_NUMBERS_WITHOUT_NAME_CHECK.includes(q.number))
    return { kind: "test-number", nameCheckId: null }
  if (!hasNameCheck(q.serviceId)) return { kind: "none", nameCheckId: null }
  const r = await checkNumber(db, q)
  if (r.kind === "not_found") return { kind: "condition", id: "name-not-found", values: {} }
  if (r.kind === "provider-down")
    return {
      kind: "condition",
      id: "provider-down",
      values: { provider: nameCheckProvider(q.serviceId) },
    }
  if (r.kind === "unavailable")
    return {
      kind: "condition",
      id: "name-check-unavailable",
      values: { biller: tMaybe(`biller.${q.serviceId}`) ?? q.serviceId },
    }
  const s = (v: bigint | null) => (v === null ? null : v.toString())
  return {
    kind: "found",
    name: r.name,
    address: r.address,
    owesKobo: s(r.owesKobo),
    minimumKobo: s(r.minimumKobo),
    status: r.status,
    dueDate: r.dueDate,
    bouquet: r.bouquet,
    renewalKobo: s(r.renewalKobo),
    nameCheckId: r.id,
  }
}
