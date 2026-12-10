/**
 * Web push (acceptance/S06.md D-S06-15): one subscription per browser, made in Settings or after the first delivered
 * payment or purchase. The worker pushes each new notice to the account's browsers within seconds: the title, the
 * body and the app path only, rendered from the notice's words, so a token, a PIN or a card number never travels. A
 * browser that has gone (404 or 410) is forgotten.
 */
import { APEX_DOMAIN, MINUTE } from "@uchi/config"
import { account, type Db, notice, pushSubscription } from "@uchi/db"
import { withLang } from "@uchi/i18n"
import { and, eq, gt, inArray, isNull } from "drizzle-orm"
import { sendNotification, setVapidDetails } from "web-push"
import type { Viewer } from "./auth.ts"
import { env } from "./env.ts"
import { noticeWords, wants } from "./notices.ts"

export type PushKeys = { endpoint: string; keys: { p256dh: string; auth: string } }

/** The public key browsers subscribe with (null when push isn't set up on this server). */
export const pushPublicKey = () => env.vapidPublic() ?? null

export async function savePushSubscription(
  db: Db,
  viewer: Viewer,
  sub: PushKeys,
  userAgent: string | null,
): Promise<void> {
  await db
    .insert(pushSubscription)
    .values({
      accountId: viewer.accountId,
      endpoint: sub.endpoint,
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
      userAgent: userAgent?.slice(0, 200) ?? null,
    })
    .onConflictDoUpdate({
      target: pushSubscription.endpoint,
      set: { accountId: viewer.accountId, p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    })
}

export async function removePushSubscription(db: Db, viewer: Viewer, endpoint: string) {
  await db
    .delete(pushSubscription)
    .where(
      and(
        eq(pushSubscription.endpoint, endpoint),
        eq(pushSubscription.accountId, viewer.accountId),
      ),
    )
}

/** Asked once, after the first delivered payment or first purchase: was it asked already? */
export async function markPushAsked(db: Db, viewer: Viewer) {
  await db
    .update(account)
    .set({ pushAskedAt: new Date() })
    .where(and(eq(account.id, viewer.accountId), isNull(account.pushAskedAt)))
}

let ready = false
function setUp(): boolean {
  if (ready) return true
  const pub = env.vapidPublic()
  const priv = env.vapidPrivate()
  if (!pub || !priv) return false
  setVapidDetails(`mailto:hello@${APEX_DOMAIN}`, pub, priv)
  ready = true
  return true
}

/** Notices not yet pushed (the last 10 minutes; older ones are only in the bell), sent to every browser of theirs. */
export async function sendDuePushes(db: Db): Promise<number> {
  const due = await db
    .select({ n: notice, prefs: account.notifyPrefs, lang: account.lang })
    .from(notice)
    .innerJoin(account, eq(account.id, notice.accountId))
    .where(and(isNull(notice.pushedAt), gt(notice.createdAt, new Date(Date.now() - 10 * MINUTE))))
    .limit(50)
  if (due.length === 0) return 0
  const can = setUp()
  const accounts = [...new Set(due.map((d) => d.n.accountId))]
  const subs = can
    ? await db.select().from(pushSubscription).where(inArray(pushSubscription.accountId, accounts))
    : []
  let sent = 0
  for (const { n, prefs, lang } of due) {
    // claimed first: a second worker never pushes the same notice
    const [claimed] = await db
      .update(notice)
      .set({ pushedAt: new Date() })
      .where(and(eq(notice.id, n.id), isNull(notice.pushedAt)))
      .returning({ id: notice.id })
    if (!claimed || !can || !wants(prefs, n.topic)) continue
    const words = withLang(lang, () => noticeWords(n.kind, n.values))
    const payload = JSON.stringify({
      title: words.title,
      body: words.body,
      href: `${env.appOrigin()}${n.href}`,
      tag: n.dedupe,
    })
    for (const s of subs.filter((x) => x.accountId === n.accountId)) {
      try {
        await sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          payload,
          { TTL: 60 * 60, urgency: "high", timeout: 10_000 },
        )
        await db
          .update(pushSubscription)
          .set({ lastOkAt: new Date() })
          .where(eq(pushSubscription.id, s.id))
        sent++
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode
        if (status === 404 || status === 410)
          await db.delete(pushSubscription).where(eq(pushSubscription.id, s.id))
        else console.error(`push ${s.id}: ${status ?? (e instanceof Error ? e.message : e)}`)
      }
    }
  }
  return sent
}
