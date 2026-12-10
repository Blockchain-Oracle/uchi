/**
 * Whose meter, smartcard or JAMB profile it is, before anyone pays: asked of VTpass at most once per 30 s for the
 * same number (shared by every viewer), and kept so the quote binds the name that was shown.
 */
import type { NameCheckAnswer } from "@uchi/api"
import {
  NAME_CHECK_DEDUPE_MS,
  NIGERIA_BILLERS,
  TEST_NUMBERS_WITHOUT_NAME_CHECK,
} from "@uchi/config"
import { type Db, nameCheck } from "@uchi/db"
import { tMaybe } from "@uchi/i18n"
import { type NameCheck, nameCheckOf } from "@uchi/providers"
import { and, desc, eq, gt } from "drizzle-orm"
import { vtpass } from "./vtpass.ts"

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
    const since = new Date(Date.now() - NAME_CHECK_DEDUPE_MS)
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
    const answer = await vtpass().verify({
      serviceID: q.serviceId,
      billersCode: q.number,
      ...(q.variant ? { type: q.variant } : {}),
    })
    const ms = Date.now() - asked
    const result = nameCheckOf(answer)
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
    return { kind: "condition", id: "provider-down", values: { provider: "VTpass" } }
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
