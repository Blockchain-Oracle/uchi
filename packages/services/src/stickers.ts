/**
 * Tap stickers (acceptance/S04.md D-S04-9, flows/tap-sticker.md): an NFC tag or a printed QR holding `/t/<id>`, made
 * from a saved bill. Whoever taps sees the bill with its name checked live, then pays it with Face ID or a wallet
 * through a link the sticker makes on the spot: the link keeps the number on the server, holds one payer at a time
 * and has no owner, so the sticker's own owner can pay it too.
 */
import { randomBytes } from "node:crypto"
import type { BillAsk, LinkView, StickerView, TapView } from "@uchi/api"
import {
  type BillKind,
  STICKER_KINDS,
  STICKER_LIMITS,
  STICKER_LINK_TTL_MS,
  TEST_NUMBERS_WITHOUT_NAME_CHECK,
} from "@uchi/config"
import { type ConditionId, maskName, sameName } from "@uchi/core"
import { account, type Db, payLink, savedBill, sticker } from "@uchi/db"
import { and, desc, eq, gt, isNull, lt, or, sql } from "drizzle-orm"
import { raiseAlarm } from "./alarms.ts"
import type { BillProblem } from "./bills.ts"
import { type Actor, paidBefore, viewLink } from "./links.ts"
import { checkNumber, hasNameCheck } from "./name-check.ts"
import { price } from "./quotes.ts"

type Row = typeof sticker.$inferSelect
type Bill = typeof savedBill.$inferSelect

const newStickerId = () => randomBytes(9).toString("base64url")
type Condition = { kind: "condition"; id: ConditionId; values: Record<string, string> }
const condition = (id: ConditionId, values: Record<string, string> = {}): Condition => ({
  kind: "condition",
  id,
  values,
})

export const stickerView = (s: Row): StickerView => ({
  id: s.id,
  label: s.label,
  madeBy: s.madeBy,
  presetKobo: s.presetKobo?.toString() ?? null,
  createdAt: s.createdAt.toISOString(),
  writtenAt: s.writtenAt?.toISOString() ?? null,
  lockedAt: s.lockedAt?.toISOString() ?? null,
  revokedAt: s.revokedAt?.toISOString() ?? null,
  reportedAt: s.reportedAt?.toISOString() ?? null,
  reports: s.reports,
})

export async function stickersOf(db: Db, accountId: string, savedBillId: string) {
  const rows = await db
    .select()
    .from(sticker)
    .where(and(eq(sticker.accountId, accountId), eq(sticker.savedBillId, savedBillId)))
    .orderBy(desc(sticker.createdAt))
  return rows.map(stickerView)
}

/** Makes a sticker on one of the account's saved bills. */
export async function makeSticker(
  db: Db,
  accountId: string,
  req: {
    savedBillId: string
    label: string
    madeBy: string
    presetKobo: bigint | null
    phone: string | null
  },
): Promise<{ kind: "made"; sticker: StickerView } | Condition | null> {
  const [bill] = await db
    .select()
    .from(savedBill)
    .where(and(eq(savedBill.id, req.savedBillId), eq(savedBill.accountId, accountId)))
  if (!bill) return null
  if (!(STICKER_KINDS as readonly string[]).includes(bill.kind)) return condition("sticker-kind")
  const [n] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(sticker)
    .where(and(eq(sticker.savedBillId, bill.id), isNull(sticker.revokedAt)))
  if ((n?.n ?? 0) >= STICKER_LIMITS.perBill) return condition("sticker-limit")
  const [row] = await db
    .insert(sticker)
    .values({
      id: newStickerId(),
      accountId,
      savedBillId: bill.id,
      label: req.label.trim(),
      madeBy: req.madeBy.trim(),
      presetKobo: req.presetKobo,
      phone: req.phone,
    })
    .returning()
  if (!row) throw new Error("sticker not saved")
  return { kind: "made", sticker: stickerView(row) }
}

/** The owner's changes: written to a tag, locked, or turned off. */
export async function markSticker(
  db: Db,
  accountId: string,
  id: string,
  what: "written" | "locked" | "revoked",
): Promise<StickerView | null> {
  const now = new Date()
  const set =
    what === "written"
      ? { writtenAt: now }
      : what === "locked"
        ? { writtenAt: now, lockedAt: now }
        : { revokedAt: now }
  const [row] = await db
    .update(sticker)
    .set(set)
    .where(and(eq(sticker.id, id), eq(sticker.accountId, accountId)))
    .returning()
  return row ? stickerView(row) : null
}

/** A report flags the sticker and tells the operator; it never turns the sticker off by itself (D-S04-9). */
export async function reportSticker(db: Db, id: string): Promise<boolean> {
  const [row] = await db
    .update(sticker)
    .set({ reportedAt: new Date(), reports: sql`${sticker.reports} + 1` })
    .where(eq(sticker.id, id))
    .returning({ id: sticker.id, reports: sticker.reports })
  if (!row) return false
  await raiseAlarm(db, "sticker-reported", `A tap sticker was reported (${row.reports} so far)`, {
    subject: row.id,
  })
  return true
}

async function load(db: Db, id: string): Promise<{ s: Row; bill: Bill | null } | null> {
  const [row] = await db
    .select({ s: sticker, bill: savedBill })
    .from(sticker)
    .leftJoin(savedBill, eq(savedBill.id, sticker.savedBillId))
    .where(eq(sticker.id, id))
  return row ?? null
}

/** The live name check `/t` shows: the name now, and whether it still matches the one the owner saved. */
async function liveName(db: Db, bill: Bill) {
  if (TEST_NUMBERS_WITHOUT_NAME_CHECK.includes(bill.number) || !hasNameCheck(bill.serviceId))
    return { name: bill.verifiedName, checked: false, changed: false, renewKobo: null }
  const r = await checkNumber(db, {
    serviceId: bill.serviceId,
    number: bill.number,
    variant: bill.variant ?? undefined,
  }).catch(() => null)
  if (!r || r.kind !== "found")
    return { name: bill.verifiedName, checked: false, changed: false, renewKobo: null }
  return {
    name: r.name,
    checked: true,
    changed: bill.verifiedName !== null && !sameName(r.name, bill.verifiedName),
    renewKobo: r.renewalKobo,
  }
}

const askOf = (bill: Bill, phone: string | null): BillAsk => ({
  kind: bill.kind as BillKind,
  serviceId: bill.serviceId,
  number: bill.number,
  ...(bill.variant ? { variant: bill.variant } : {}),
  ...(phone ? { phone } : {}),
})

/** What anyone who taps sees: who made it, the bill with its name checked now, and whether they paid it before. */
export async function viewTap(db: Db, id: string, actor: Actor): Promise<TapView | null> {
  const found = await load(db, id)
  if (!found) return null
  const { s, bill } = found
  const owner = actor.viewer !== null && actor.viewer.accountId === s.accountId
  const base = {
    id: s.id,
    madeBy: s.madeBy,
    createdAt: s.createdAt.toISOString(),
    presetKobo: s.presetKobo?.toString() ?? null,
    viewer: { owner, signedIn: actor.viewer !== null },
    savedBillId: owner ? (bill?.id ?? null) : null,
  }
  if (s.revokedAt || !bill)
    return {
      ...base,
      state: s.revokedAt ? "revoked" : "orphaned",
      bill: null,
      renewKobo: null,
      paidBefore: false,
    }
  const live = await liveName(db, bill)
  return {
    ...base,
    state: live.changed ? "name_changed" : "active",
    bill: {
      kind: bill.kind,
      serviceId: bill.serviceId,
      variant: bill.variant,
      numberLast4: bill.number.slice(-4),
      // a changed name is never shown: the stranger at the meter only learns that it changed
      nameMasked: live.changed ? null : maskName(live.name),
      checked: live.checked,
    },
    renewKobo: live.renewKobo?.toString() ?? null,
    paidBefore: await paidBefore(db, askOf(bill, null), actor),
  }
}

/**
 * The link one tap pays through: an open one made from this sticker for the same bill in the last hour and not held
 * by anyone, or a new one. Priced and name-checked now against the name the owner saved.
 */
export async function tapLink(
  db: Db,
  id: string,
  req: { kobo?: bigint | undefined; plan?: string | undefined },
  actor: Actor,
  now = Date.now(),
): Promise<{ kind: "link"; link: LinkView } | Condition | BillProblem | null> {
  const found = await load(db, id)
  if (!found) return null
  const { s, bill } = found
  if (s.revokedAt || !bill) return condition("sticker-revoked")
  const kobo = s.presetKobo ?? req.kobo ?? null
  const kind = bill.kind as BillKind
  const ask: BillAsk = {
    ...askOf(bill, s.phone),
    ...(kind === "tv" ? { variant: "renew" } : {}),
    ...(kind === "data" ? { plan: req.plan } : kobo !== null ? { kobo: kobo.toString() } : {}),
  }
  const p = await price(db, ask, now)
  if ("kind" in p) return p
  if (
    bill.verifiedName !== null &&
    p.verifiedName !== null &&
    !sameName(p.verifiedName, bill.verifiedName)
  )
    return condition("name-changed", { asker: s.madeBy })

  const [open] = await db
    .select({ id: payLink.id, ask: payLink.ask })
    .from(payLink)
    .where(
      and(
        eq(payLink.stickerId, s.id),
        eq(payLink.status, "open"),
        eq(payLink.kobo, p.bill.kobo),
        isNull(payLink.paymentId),
        gt(payLink.expiresAt, new Date(now + 15 * 60_000)),
        or(isNull(payLink.leaseUntil), lt(payLink.leaseUntil, new Date(now))),
      ),
    )
    .orderBy(desc(payLink.createdAt))
    .limit(1)
  let linkId = open && (open.ask as BillAsk).plan === p.ask.plan ? open.id : null
  if (!linkId) {
    linkId = randomBytes(16).toString("base64url")
    await db.insert(payLink).values({
      id: linkId,
      ownerAccountId: null,
      ownerDeviceId: null,
      askedBy: s.madeBy,
      ask: p.ask,
      verifiedName: bill.verifiedName ?? p.verifiedName,
      kobo: p.bill.kobo,
      savedBillId: bill.id,
      stickerId: s.id,
      expiresAt: new Date(now + STICKER_LINK_TTL_MS),
    })
  }
  const link = await viewLink(db, linkId, actor, now)
  if (!link) throw new Error("tap link not saved")
  return { kind: "link", link }
}

/** The sticker's owner may see what a payment through their sticker delivered (D-S04-5: the asker). */
export async function ownsSticker(db: Db, stickerId: string, actor: Actor): Promise<boolean> {
  if (!actor.viewer) return false
  const [row] = await db
    .select({ id: sticker.id })
    .from(sticker)
    .where(and(eq(sticker.id, stickerId), eq(sticker.accountId, actor.viewer.accountId)))
  return row !== undefined
}

/** The owner's contact phone, to prefill the sticker's token phone. */
export async function contactPhoneOf(db: Db, accountId: string): Promise<string | null> {
  const [row] = await db
    .select({ phone: account.contactPhone })
    .from(account)
    .where(eq(account.id, accountId))
  return row?.phone ?? null
}
