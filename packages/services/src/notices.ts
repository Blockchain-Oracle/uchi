/**
 * The bell, push and the email fallback (acceptance/S06.md D-S06-14 to D-S06-16). Every event that tells a person
 * something writes one `notice` row (once: `dedupe`), in the same transaction as the change when there is one. The
 * words are rendered when read, from `kind` and `values` (`notice.<kind>.title` / `.body` in `@uchi/i18n`), so a
 * token, a PIN or a card number is never stored here or pushed. The worker pushes unpushed rows to the account's
 * browsers; an email goes too when the event has one in `outbound.md` (some only when the account has no push).
 */
import { account, type Db, type NoticeTopic, notice, pushSubscription } from "@uchi/db"
import { tMaybe } from "@uchi/i18n"
import { and, count, desc, eq, isNull } from "drizzle-orm"
import { confirmedFor, type Exec, queueEmail } from "./email-queue.ts"
import { notify, topics } from "./notify.ts"

export type NoticeKind =
  | "delivered"
  | "taking-longer"
  | "refunded"
  | "payment-back"
  | "family-paid"
  | "tv-due"
  | "auto-on"
  | "auto-heads-up"
  | "auto-needs"
  | "auto-delivered"
  | "auto-ended"
  | "auto-stopped"
  | "ai-paid"
  | "ai-refused"
  | "ai-stopped"
  | "allowance-ending"
  | "purchase-held"
  | "purchase-declined"
  | "purchase-different"
  | "purchase-refunded"
  | "device-added"
  | "device-removed"
  | "received"
  | "payment-reversed"
  | "link-expiring"
  | "link-expired"
  | "ai-weekly"
  | "card-weekly"
  | "invoice-paid"
  | "invoice-opened"

export const NOTICE_TOPIC: Record<NoticeKind, NoticeTopic> = {
  delivered: "delivered",
  "taking-longer": "delivered",
  refunded: "refunded",
  "payment-back": "refunded",
  "family-paid": "family",
  "tv-due": "tv",
  "auto-on": "auto",
  "auto-heads-up": "auto",
  "auto-needs": "auto",
  "auto-delivered": "auto",
  "auto-ended": "auto",
  "auto-stopped": "auto",
  "ai-paid": "ai",
  "ai-refused": "ai",
  "ai-stopped": "ai",
  "allowance-ending": "ai",
  "purchase-held": "card",
  "purchase-declined": "card",
  "purchase-different": "card",
  "purchase-refunded": "card",
  "device-added": "security",
  "device-removed": "security",
  received: "delivered",
  "payment-reversed": "refunded",
  "link-expiring": "family",
  "link-expired": "family",
  "ai-weekly": "ai",
  "card-weekly": "card",
  "invoice-paid": "invoices",
  "invoice-opened": "invoices",
}

/**
 * Which notices also go by email (`outbound.md` § Email), and when: `always`, or `no-push` (only when the account has
 * no browser with push on: the heads-up and TV due). Delivered and refunded keep their own richer emails (S04).
 */
const EMAIL: Partial<Record<NoticeKind, "always" | "no-push">> = {
  "tv-due": "no-push",
  "auto-heads-up": "no-push",
  "auto-needs": "always",
  "auto-ended": "always",
  "ai-stopped": "always",
  "allowance-ending": "always",
  "device-added": "always",
  "device-removed": "always",
  "payment-reversed": "always",
  "link-expiring": "always",
  "link-expired": "always",
  "ai-weekly": "always",
  "card-weekly": "always",
  "invoice-paid": "always",
}

export type NoticeInput = {
  kind: NoticeKind
  values?: Record<string, string | number>
  /** The app path it opens, without `/app` ("/payments/p_…"). */
  href: string
  /** Once per event: the same key never writes twice. */
  dedupe: string
}

const str = (v: Record<string, string | number> = {}) =>
  Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)]))

/** May this account be told about this topic (its switch in Settings; security always)? */
export function wants(prefs: Partial<Record<NoticeTopic, boolean>>, topic: NoticeTopic): boolean {
  return topic === "security" || prefs[topic] !== false
}

/** Writes the notice (and its email, when it has one) for an account; nothing if it was written before. */
type NoticeDb = Exec & Pick<Db, "execute">

export async function addNotice(db: NoticeDb, accountId: string, n: NoticeInput): Promise<boolean> {
  const topic = NOTICE_TOPIC[n.kind]
  const values = str(n.values)
  const [row] = await db
    .insert(notice)
    .values({ accountId, topic, kind: n.kind, values, href: n.href, dedupe: n.dedupe })
    .onConflictDoNothing({ target: notice.dedupe })
    .returning({ id: notice.id })
  if (!row) return false
  const how = EMAIL[n.kind]
  if (how) {
    const [a] = await db
      .select({ prefs: account.notifyPrefs })
      .from(account)
      .where(eq(account.id, accountId))
    const subs =
      how === "no-push"
        ? ((
            await db
              .select({ n: count() })
              .from(pushSubscription)
              .where(eq(pushSubscription.accountId, accountId))
          )[0]?.n ?? 0)
        : 0
    if (a && wants(a.prefs, topic) && subs === 0)
      for (const addr of await confirmedFor(db, { kind: "account", id: accountId }))
        await queueEmail(db, {
          addressId: addr.id,
          kind: "notice",
          ref: row.id,
          dedupe: `notice:${row.id}:${addr.id}`,
          data: { kind: n.kind, href: n.href, ...values },
        })
  }
  // the bell moves at once in every open tab
  await notify(db, topics.account(accountId)).catch(() => undefined)
  return true
}

/** A notice's words, rendered now (the bell, the push and the email read the same ones). */
export function noticeWords(kind: string, values: Record<string, string>) {
  // what an auto top-up needs reads as its condition (its own words first)
  const body =
    kind === "auto-needs"
      ? (tMaybe(`auto.needs.${values.condition}`, values) ??
        tMaybe(`condition.${values.condition}`, values))
      : tMaybe(`notice.${kind}.body`, values)
  return { title: tMaybe(`notice.${kind}.title`, values) ?? kind, body: body ?? "" }
}

export type NoticeView = {
  id: string
  kind: string
  title: string
  body: string
  href: string
  read: boolean
  createdAt: string
}

/** The bell: the newest 30 and how many are unread. */
export async function noticesOf(db: Db, accountId: string) {
  const rows = await db
    .select()
    .from(notice)
    .where(eq(notice.accountId, accountId))
    .orderBy(desc(notice.createdAt))
    .limit(30)
  const [unread] = await db
    .select({ n: count() })
    .from(notice)
    .where(and(eq(notice.accountId, accountId), isNull(notice.readAt)))
  return {
    unread: unread?.n ?? 0,
    notices: rows.map(
      (r): NoticeView => ({
        id: r.id,
        kind: r.kind,
        ...noticeWords(r.kind, r.values),
        href: r.href,
        read: r.readAt !== null,
        createdAt: r.createdAt.toISOString(),
      }),
    ),
  }
}

/** Mark one notice (or all) read. */
export async function readNotices(db: Db, accountId: string, id?: string): Promise<void> {
  await db
    .update(notice)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notice.accountId, accountId),
        isNull(notice.readAt),
        ...(id ? [eq(notice.id, id)] : []),
      ),
    )
  await notify(db, topics.account(accountId)).catch(() => undefined)
}
