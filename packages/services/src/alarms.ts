/**
 * Operator alarms (acceptance/S02.md D-S02-21): a row in `alarm`, an error line in the log, and an email through
 * Resend when `OPERATOR_EMAIL` is set. One open alarm per kind and subject: a repeat keeps the first time and email, and only brings its message up to date.
 */
import { APEX_DOMAIN } from "@uchi/config"
import { alarm, type Db } from "@uchi/db"
import { and, eq, isNull, sql } from "drizzle-orm"
import { env } from "./env.ts"

export async function raiseAlarm(
  db: Db,
  kind: string,
  message: string,
  data: Record<string, unknown> = {},
) {
  const subject = typeof data.subject === "string" ? data.subject : null
  const [open] = await db
    .select({ id: alarm.id, message: alarm.message })
    .from(alarm)
    .where(
      and(
        eq(alarm.kind, kind),
        isNull(alarm.resolvedAt),
        subject ? sql`${alarm.data}->>'subject' = ${subject}` : sql`true`,
      ),
    )
    .limit(1)
  if (open) {
    // the same alarm, still open: its line follows the latest numbers, without a new email
    if (open.message !== message)
      await db.update(alarm).set({ message }).where(eq(alarm.id, open.id))
    return
  }
  const [row] = await db.insert(alarm).values({ kind, message, data }).returning({ id: alarm.id })
  console.error(`alarm ${kind}: ${message}`)
  const to = env.operatorEmail()
  const key = env.resendKey()
  if (!to || !key || !row) return
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: `Uchi alarms <alarms@${APEX_DOMAIN}>`,
      to: [to],
      subject: `Uchi alarm: ${kind}`,
      text: `${message}\n\n${JSON.stringify(data, null, 2)}`,
    }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null)
  if (res?.ok) await db.update(alarm).set({ emailedAt: new Date() }).where(eq(alarm.id, row.id))
}

/** Clears an open alarm once its cause is gone. */
export async function resolveAlarm(db: Db, kind: string, subject?: string) {
  await db
    .update(alarm)
    .set({ resolvedAt: new Date() })
    .where(
      and(
        eq(alarm.kind, kind),
        isNull(alarm.resolvedAt),
        subject ? sql`${alarm.data}->>'subject' = ${subject}` : sql`true`,
      ),
    )
}
