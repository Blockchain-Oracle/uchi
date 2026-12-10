/**
 * What producers call to queue an email (acceptance/S04.md D-S04-11): a row in `email`, written in the same
 * transaction as the change it tells about, so it is sent exactly when that change commits and never twice (`dedupe`).
 * Only confirmed addresses get anything but the confirmation itself. The worker renders and sends (emails.ts).
 */
import { EMAIL_LIMITS, HOUR } from "@uchi/config"
import { card, type Db, email, emailAddress, payLink, sticker } from "@uchi/db"
import { lang } from "@uchi/i18n"
import { and, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm"

/** A database or a transaction: both read and write the same way. */
export type Exec = Pick<Db, "select" | "insert">

type Kind = (typeof email.$inferInsert)["kind"]

/** Who an address belongs to: an account, a pay link a signed-out person asked with, or a payment a wallet made. */
export type EmailOwner =
  | { kind: "account"; id: string }
  | { kind: "link"; id: string }
  | { kind: "payment"; id: string }

const ownerColumn = (o: EmailOwner) =>
  o.kind === "account"
    ? eq(emailAddress.accountId, o.id)
    : o.kind === "link"
      ? eq(emailAddress.linkId, o.id)
      : eq(emailAddress.paymentId, o.id)

/** The confirmed, not removed, addresses of an owner (an account has one; an older one is removed on confirm). */
export async function confirmedFor(db: Exec, o: EmailOwner) {
  return db
    .select({ id: emailAddress.id, address: emailAddress.address })
    .from(emailAddress)
    .where(and(ownerColumn(o), isNotNull(emailAddress.confirmedAt), isNull(emailAddress.removedAt)))
}

export async function queueEmail(
  db: Exec,
  row: {
    addressId: string
    kind: Kind
    ref: string
    dedupe: string
    data?: Record<string, string>
  },
): Promise<void> {
  // the language of whoever caused it, when a request did (the worker's own notices read the account's at send time)
  await db
    .insert(email)
    .values({ ...row, data: { lang: lang(), ...row.data } })
    .onConflictDoNothing({ target: email.dedupe })
}

type PaymentLike = { id: string; status: string; accountId: string; linkId: string | null }

/** Delivered (late too) or money back: the emails a payment's new status sends, if any. */
export const paymentEmailKind = (status: string): "delivered" | "refunded" | null =>
  status === "delivered" || status === "delivered_after_refund"
    ? "delivered"
    : status === "refunded" || status === "reclaimed"
      ? "refunded"
      : null

/**
 * Everyone owed an email about a payment, each address once (D-S04-5's list): the account that paid, the address a
 * wallet payer gave, and for a link's payment its asker (account or the address given on the link) and, for a
 * sticker's, the sticker's owner. The payer's role wins when one address is both.
 */
export async function paymentRecipients(db: Exec, p: PaymentLike) {
  const out = new Map<
    string,
    { addressId: string; role: "payer" | "asker"; why: EmailOwner["kind"] }
  >()
  const add = (
    rows: { id: string; address: string }[],
    role: "payer" | "asker",
    why: EmailOwner["kind"],
  ) => {
    for (const r of rows)
      if (!out.has(r.address)) out.set(r.address, { addressId: r.id, role, why })
  }
  add(await confirmedFor(db, { kind: "account", id: p.accountId }), "payer", "account")
  add(await confirmedFor(db, { kind: "payment", id: p.id }), "payer", "payment")
  if (p.linkId) {
    const [link] = await db
      .select({ owner: payLink.ownerAccountId, stickerId: payLink.stickerId })
      .from(payLink)
      .where(eq(payLink.id, p.linkId))
    if (link?.owner)
      add(await confirmedFor(db, { kind: "account", id: link.owner }), "asker", "account")
    add(await confirmedFor(db, { kind: "link", id: p.linkId }), "asker", "link")
    if (link?.stickerId) {
      const [s] = await db
        .select({ accountId: sticker.accountId })
        .from(sticker)
        .where(eq(sticker.id, link.stickerId))
      if (s) add(await confirmedFor(db, { kind: "account", id: s.accountId }), "asker", "account")
    }
  }
  return [...out.values()]
}

/** Called wherever a payment's status changes (payments.ts): queues its delivered or money-back emails. */
export async function queuePaymentEmails(db: Exec, p: PaymentLike): Promise<void> {
  const kind = paymentEmailKind(p.status)
  if (!kind) return
  for (const r of await paymentRecipients(db, p))
    await queueEmail(db, {
      addressId: r.addressId,
      kind,
      ref: p.id,
      dedupe: `${kind}:${p.id}:${r.addressId}`,
      data: { role: r.role, why: r.why, status: p.status },
    })
}

export type CardEvent =
  | "frozen"
  | "unfrozen"
  | "stopped"
  | "limit"
  | "details"
  | "shared"
  | "opened"

/** A card's security notice to its owner (frozen, stopped, limit changed, details shown, shared, link opened). */
export async function queueCardNotice(
  db: Exec,
  accountId: string,
  cardId: string,
  event: CardEvent,
  key: string,
  data: Record<string, string> = {},
): Promise<void> {
  for (const a of await confirmedFor(db, { kind: "account", id: accountId }))
    await queueEmail(db, {
      addressId: a.id,
      kind: "card-notice",
      ref: cardId,
      dedupe: `card-notice:${cardId}:${event}:${key}:${a.id}`,
      data: { ...data, event },
    })
}

/** "You owe": a purchase charged more than its hold, and Uchi paid the rest. */
export async function queueCardOwed(
  db: Exec,
  accountId: string,
  cardId: string,
  purchaseId: string,
  owed: bigint,
): Promise<void> {
  for (const a of await confirmedFor(db, { kind: "account", id: accountId }))
    await queueEmail(db, {
      addressId: a.id,
      kind: "card-owed",
      ref: cardId,
      dedupe: `card-owed:${purchaseId}:${a.id}`,
      data: { purchaseId, owed: owed.toString() },
    })
}

/** Every minute (worker upkeep): cards whose last day is near get one "ends soon" email. */
export async function queueCardEnding(db: Db, now = Date.now()): Promise<number> {
  const soon = new Date(now + EMAIL_LIMITS.cardEndingDays * 24 * HOUR)
  const cards = await db
    .select({ id: card.id, accountId: card.accountId })
    .from(card)
    .where(
      and(
        or(eq(card.state, "ready"), eq(card.state, "frozen")),
        gt(card.endsAt, new Date(now)),
        lte(card.endsAt, soon),
      ),
    )
  if (cards.length === 0) return 0
  const addresses = await db
    .select({ id: emailAddress.id, accountId: emailAddress.accountId })
    .from(emailAddress)
    .where(
      and(
        inArray(
          emailAddress.accountId,
          cards.map((c) => c.accountId),
        ),
        isNotNull(emailAddress.confirmedAt),
        isNull(emailAddress.removedAt),
      ),
    )
  let queued = 0
  for (const c of cards)
    for (const a of addresses.filter((x) => x.accountId === c.accountId)) {
      await queueEmail(db, {
        addressId: a.id,
        kind: "card-ending",
        ref: c.id,
        dedupe: `card-ending:${c.id}:${a.id}`,
      })
      queued++
    }
  return queued
}

/** How many confirmation links went to an address in the last hour (a stranger can't flood someone's inbox). */
export async function confirmsLastHour(
  db: Exec,
  address: string,
  now = Date.now(),
): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(email)
    .innerJoin(emailAddress, eq(email.addressId, emailAddress.id))
    .where(
      and(
        eq(emailAddress.address, address),
        eq(email.kind, "confirm"),
        gt(email.createdAt, new Date(now - HOUR)),
      ),
    )
  return row?.n ?? 0
}
