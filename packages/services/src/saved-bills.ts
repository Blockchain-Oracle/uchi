/**
 * A saved bill's own page (acceptance/S04.md D-S04-8): its payments and every token they delivered, its pay links,
 * the name checked again with the time it was checked, and rename, Confirm a new name, and delete.
 */
import type { LinkView, PrivatePayment, SavedBillView } from "@uchi/api"
import { sameName } from "@uchi/core"
import { type Db, nameCheck, payLink, payment, quote, savedBill, sticker } from "@uchi/db"
import { and, desc, eq, inArray, or } from "drizzle-orm"
import { type Actor, myLinks } from "./links.ts"
import { nameCheckAnswer } from "./name-check.ts"
import { privatePayment } from "./payments.ts"
import { stickersOf } from "./stickers.ts"

type Row = typeof savedBill.$inferSelect

async function own(db: Db, accountId: string, id: string): Promise<Row | null> {
  const [row] = await db
    .select()
    .from(savedBill)
    .where(and(eq(savedBill.id, id), eq(savedBill.accountId, accountId)))
  return row ?? null
}

/** When this number's name was last asked of the biller, and what it said. */
async function lastCheck(db: Db, b: Row) {
  const [c] = await db
    .select({ at: nameCheck.checkedAt, result: nameCheck.result })
    .from(nameCheck)
    .where(and(eq(nameCheck.serviceId, b.serviceId), eq(nameCheck.number, b.number)))
    .orderBy(desc(nameCheck.checkedAt))
    .limit(1)
  return c ?? null
}

export async function savedBillView(
  db: Db,
  actor: Actor & { viewer: NonNullable<Actor["viewer"]> },
  id: string,
): Promise<SavedBillView | null> {
  const accountId = actor.viewer.accountId
  const b = await own(db, accountId, id)
  if (!b) return null
  // its links (asked of family, or made by a sticker tap): what others paid through them belongs here too
  const linkIds = (
    await db.select({ id: payLink.id }).from(payLink).where(eq(payLink.savedBillId, b.id))
  ).map((l) => l.id)
  const rows = await db
    .select({ p: payment, q: quote })
    .from(payment)
    .innerJoin(quote, eq(quote.id, payment.quoteId))
    .where(
      and(
        eq(payment.serviceId, b.serviceId),
        eq(payment.number, b.number),
        or(
          eq(payment.accountId, accountId),
          linkIds.length ? inArray(payment.linkId, linkIds) : undefined,
        ),
      ),
    )
    .orderBy(desc(payment.createdAt))
    .limit(50)
  const payments: PrivatePayment[] = rows
    .filter((r) => r.p.status !== "signing" && r.p.status !== "not_funded")
    .map((r) => privatePayment(r.p, r.q))
  const links: LinkView[] = (await myLinks(db, actor)).filter(
    (l) => l.owner?.ask.serviceId === b.serviceId && l.owner.ask.number === b.number,
  )
  const check = await lastCheck(db, b)
  const found = check && (check.result as { kind?: string; name?: string }).kind === "found"
  return {
    id: b.id,
    label: b.label,
    kind: b.kind,
    serviceId: b.serviceId,
    number: b.number,
    variant: b.variant,
    verifiedName: b.verifiedName,
    checkedAt: check ? check.at.toISOString() : null,
    nameNow: found ? ((check.result as { name?: string }).name ?? null) : null,
    payments,
    links,
    stickers: await stickersOf(db, accountId, b.id),
  }
}

/**
 * Asks the biller again (reusing a check from the last 30 s): `changed` when the name differs from the one saved
 * (D-S04-6), so the page can stop and offer Confirm.
 */
export async function recheckSavedBill(
  db: Db,
  accountId: string,
  id: string,
): Promise<{ name: string | null; changed: boolean; condition: string | null } | null> {
  const b = await own(db, accountId, id)
  if (!b) return null
  const r = await nameCheckAnswer(db, {
    serviceId: b.serviceId,
    number: b.number,
    variant: b.variant ?? undefined,
  })
  if (r.kind === "condition") return { name: null, changed: false, condition: r.id }
  if (r.kind !== "found") return { name: null, changed: false, condition: null }
  return {
    name: r.name,
    changed: b.verifiedName !== null && !sameName(r.name, b.verifiedName),
    condition: null,
  }
}

/** The owner says the new name is right: it becomes the saved one. */
export async function confirmSavedName(db: Db, accountId: string, id: string): Promise<boolean> {
  const now = await recheckSavedBill(db, accountId, id)
  if (!now?.name) return false
  await db
    .update(savedBill)
    .set({ verifiedName: now.name })
    .where(and(eq(savedBill.id, id), eq(savedBill.accountId, accountId)))
  return true
}

export async function renameSavedBill(
  db: Db,
  accountId: string,
  id: string,
  label: string,
): Promise<boolean> {
  const done = await db
    .update(savedBill)
    .set({ label })
    .where(and(eq(savedBill.id, id), eq(savedBill.accountId, accountId)))
    .returning({ id: savedBill.id })
  return done.length > 0
}

/** Deletes the bill; links made from it keep working and its stickers stop, neither pointing back to it. */
export async function deleteSavedBill(db: Db, accountId: string, id: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [b] = await tx
      .select({ id: savedBill.id })
      .from(savedBill)
      .where(and(eq(savedBill.id, id), eq(savedBill.accountId, accountId)))
      .for("update")
    if (!b) return false
    await tx.update(payLink).set({ savedBillId: null }).where(eq(payLink.savedBillId, id))
    // its stickers stay, pointing nowhere: a tap says so (flows/tap-sticker.md)
    await tx.update(sticker).set({ savedBillId: null }).where(eq(sticker.savedBillId, id))
    await tx.delete(savedBill).where(eq(savedBill.id, id))
    return true
  })
}
