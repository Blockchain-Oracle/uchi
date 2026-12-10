/**
 * Notices nobody's action starts (acceptance/S06.md D-S06-16, `surfaces/outbound.md`): a TV decoder due in 3 days
 * (no auto top-up on it), an AI app's allowance or an auto top-up ending in 3 days, a pay link nobody has paid with
 * a day left and one that expired, and Monday's weekly digests for each AI app and each card. The worker runs this
 * every minute; each notice's `dedupe` key makes a second run write nothing.
 */

import { addresses } from "@uchi/chain"
import { currencyOf, DAY, HOUR, REMINDERS } from "@uchi/config"
import { formatBillAmount, formatNaira, formatUsd, lagosDate, parseDueDate } from "@uchi/core"
import {
  account,
  agentAllowance,
  agentRefusal,
  autoTopup,
  card,
  type Db,
  nameCheck,
  oauthGrant,
  payLink,
  payment,
  purchase,
  savedBill,
  tokenTransfer,
} from "@uchi/db"
import { localeTag, t, tMaybe } from "@uchi/i18n"
import { and, count, desc, eq, gt, gte, inArray, isNotNull, lt, notInArray, sql } from "drizzle-orm"
import type { Hex } from "viem"
import { availableOf } from "./cards.ts"
import { checkNumber } from "./name-check.ts"
import { addNotice } from "./notices.ts"

const biller = (id: string) => tMaybe(`biller.${id}`) ?? id
const dayOf = (iso: string) =>
  new Intl.DateTimeFormat(localeTag(), { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  )
const dateOf = (d: Date) =>
  new Intl.DateTimeFormat(localeTag(), {
    day: "numeric",
    month: "short",
    timeZone: "Africa/Lagos",
  }).format(d)

/** TV due in 3 days or fewer, from the last name check (refreshed once a day per decoder, a few an hour). */
async function tvDue(db: Db, now: number) {
  const bills = await db
    .select()
    .from(savedBill)
    .where(
      and(
        eq(savedBill.kind, "tv"),
        sql`${savedBill.serviceId} <> 'showmax'`,
        sql`not exists (select 1 from ${autoTopup} where ${autoTopup.savedBillId} = ${savedBill.id} and ${autoTopup.state} in ('active','signing','stopping'))`,
      ),
    )
  const today = lagosDate(now)
  let refreshed = 0
  for (const b of bills) {
    const [last] = await db
      .select()
      .from(nameCheck)
      .where(and(eq(nameCheck.serviceId, b.serviceId), eq(nameCheck.number, b.number)))
      .orderBy(desc(nameCheck.checkedAt))
      .limit(1)
    let result = last?.result as { kind?: string; dueDate?: unknown } | undefined
    if (
      (!last || now - last.checkedAt.getTime() > DAY) &&
      refreshed < REMINDERS.tvChecksPerHour &&
      new Date(now).getUTCMinutes() === 0
    ) {
      refreshed++
      const fresh = await checkNumber(db, { serviceId: b.serviceId, number: b.number }).catch(
        () => null,
      )
      if (fresh) result = fresh as typeof result
    }
    if (result?.kind !== "found") continue
    const due = parseDueDate(result.dueDate)
    if (!due || due < today) continue
    const days = (Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY
    if (days * DAY > REMINDERS.soonMs) continue
    await addNotice(db, b.accountId, {
      kind: "tv-due",
      values: { label: b.label, biller: biller(b.serviceId), date: dayOf(due) },
      href: `/bills/${b.id}`,
      dedupe: `tv-due:${b.id}:${due}`,
    })
  }
}

/** An AI app's allowance or an auto top-up ending within 3 days. */
async function endingSoon(db: Db, now: number) {
  const soon = new Date(now + REMINDERS.soonMs)
  const ai = await db
    .select({ a: agentAllowance, app: oauthGrant.appName })
    .from(agentAllowance)
    .innerJoin(oauthGrant, eq(oauthGrant.id, agentAllowance.grantId))
    .where(
      and(
        eq(agentAllowance.state, "active"),
        lt(agentAllowance.endsAt, soon),
        gt(agentAllowance.endsAt, new Date(now)),
      ),
    )
  for (const { a, app } of ai)
    await addNotice(db, a.accountId, {
      kind: "allowance-ending",
      values: { app, date: dateOf(a.endsAt), cap: formatUsd(a.capPerPeriod) },
      href: `/autopay/${a.grantId}`,
      dedupe: `allowance-ending:${a.id}`,
    })
  const autos = await db
    .select({ a: autoTopup, label: savedBill.label })
    .from(autoTopup)
    .innerJoin(savedBill, eq(savedBill.id, autoTopup.savedBillId))
    .where(
      and(
        eq(autoTopup.state, "active"),
        lt(autoTopup.endsAt, soon),
        gt(autoTopup.endsAt, new Date(now)),
      ),
    )
  for (const { a, label } of autos)
    await addNotice(db, a.accountId, {
      kind: "allowance-ending",
      values: { app: label, date: dateOf(a.endsAt), cap: formatUsd(a.capPerPeriod) },
      href: `/autopay/${a.id}`,
      dedupe: `allowance-ending:${a.id}`,
    })
}

/** A pay link nobody has paid: a day left, then expired (each once, to its asker's account). */
async function links(db: Db, now: number) {
  const open = await db
    .select()
    .from(payLink)
    .where(
      and(
        eq(payLink.status, "open"),
        isNotNull(payLink.ownerAccountId),
        sql`${payLink.paymentId} is null`,
        lt(payLink.expiresAt, new Date(now + REMINDERS.linkWarnMs)),
        gt(payLink.expiresAt, new Date(now - DAY)),
      ),
    )
  for (const l of open) {
    if (!l.ownerAccountId) continue
    const ask = l.ask as { serviceId?: string; number?: string }
    const values = {
      biller: biller(ask.serviceId ?? ""),
      last4: (ask.number ?? "").slice(-4),
      naira: formatBillAmount(l.kobo, currencyOf(ask.serviceId)),
    }
    const expired = l.expiresAt.getTime() <= now
    await addNotice(db, l.ownerAccountId, {
      kind: expired ? "link-expired" : "link-expiring",
      values,
      href: `/p/${l.id}`,
      dedupe: `${expired ? "link-expired" : "link-expiring"}:${l.id}:${l.attempt}`,
    })
  }
}

/** Monday from 09:00 Lagos: last week, for each AI app and each card that did anything. */
async function weekly(db: Db, now: number) {
  const lagos = new Date(now + HOUR)
  if (lagos.getUTCDay() !== 1 || lagos.getUTCHours() < REMINDERS.digestHourLagos) return
  const week = lagosDate(now)
  const from = new Date(now - 7 * DAY)
  const paid = await db
    .select({
      grantId: agentAllowance.grantId,
      accountId: agentAllowance.accountId,
      app: oauthGrant.appName,
      cap: agentAllowance.capPerPeriod,
      n: count(),
      usd: sql<string>`coalesce(sum(${payment.usd}), 0)::text`,
    })
    .from(payment)
    .innerJoin(agentAllowance, eq(agentAllowance.id, payment.agentAllowanceId))
    .innerJoin(oauthGrant, eq(oauthGrant.id, agentAllowance.grantId))
    .where(
      and(
        gte(payment.createdAt, from),
        inArray(payment.status, ["delivered", "delivered_after_refund"]),
      ),
    )
    .groupBy(
      agentAllowance.grantId,
      agentAllowance.accountId,
      oauthGrant.appName,
      agentAllowance.capPerPeriod,
    )
  for (const p of paid) {
    const [refused] = await db
      .select({ n: count() })
      .from(agentRefusal)
      .innerJoin(agentAllowance, eq(agentAllowance.id, agentRefusal.agentAllowanceId))
      .where(and(eq(agentAllowance.grantId, p.grantId), gte(agentRefusal.createdAt, from)))
    await addNotice(db, p.accountId, {
      kind: "ai-weekly",
      values: {
        app: p.app,
        n: p.n,
        usd: formatUsd(BigInt(p.usd)),
        cap: formatUsd(p.cap),
        refused: refused?.n ?? 0,
      },
      href: `/autopay/${p.grantId}`,
      dedupe: `ai-weekly:${p.grantId}:${week}`,
    })
  }
  const bought = await db
    .select({
      cardId: purchase.cardId,
      accountId: purchase.accountId,
      name: card.name,
      cap: card.capPerPeriod,
      n: count(),
      usd: sql<string>`coalesce(sum(${purchase.captured} - ${purchase.refunded}), 0)::text`,
      declined: sql<number>`count(*) filter (where ${purchase.status} = 'declined')::int`,
    })
    .from(purchase)
    .innerJoin(card, eq(card.id, purchase.cardId))
    .where(gte(purchase.createdAt, from))
    .groupBy(purchase.cardId, purchase.accountId, card.name, card.capPerPeriod)
  for (const b of bought)
    await addNotice(db, b.accountId, {
      kind: "card-weekly",
      values: {
        card: b.name,
        n: b.n - b.declined,
        usd: formatUsd(BigInt(b.usd)),
        cap: formatUsd(b.cap),
        declined: b.declined,
      },
      href: `/card/${b.cardId}`,
      dedupe: `card-weekly:${b.cardId}:${week}`,
    })
}

/** Every minute from the worker; each part stands alone so one failing doesn't stop the rest. */
export async function queueSoonNotices(db: Db, now = Date.now()): Promise<void> {
  for (const part of [tvDue, endingSoon, links, weekly])
    await part(db, now).catch((e) => console.error(`reminders ${part.name}:`, e))
}

/**
 * A card purchase's notices (held, declined with its reason, charged a different amount, cancelled with the money
 * back), read from purchases that moved in the last 10 minutes. The gateway never writes a notice: it answers the
 * issuer and nothing else (AGENTS.md, the card's clock); this runs on the worker's push tick, every few seconds.
 */
export async function purchaseNotices(db: Db, now = Date.now()): Promise<void> {
  const rows = await db
    .select({ p: purchase, card: card.name, allowanceId: card.allowanceId })
    .from(purchase)
    .innerJoin(card, eq(card.id, purchase.cardId))
    .where(gt(purchase.updatedAt, new Date(now - 10 * 60_000)))
  for (const { p, card: cardName, allowanceId } of rows) {
    const base = { shop: p.shop, card: cardName }
    const href = `/purchases/${p.id}`
    if (p.status === "held" || p.status === "paid_some_held") {
      const room = await availableOf(allowanceId).catch(() => null)
      await addNotice(db, p.accountId, {
        kind: "purchase-held",
        values: {
          ...base,
          usd: formatUsd(p.held),
          left: room ? formatUsd(room.left) : "",
          reset: room ? dateOf(new Date(Number(room.periodEnd) * 1000)) : "",
        },
        href,
        dedupe: `purchase-held:${p.id}`,
      })
    } else if (p.status === "declined" || p.status === "late_back") {
      await addNotice(db, p.accountId, {
        kind: "purchase-declined",
        values: {
          ...base,
          reason: tMaybe(`decline.${p.declineReason ?? ""}`, p.declineValues ?? {}) ?? "",
        },
        href,
        dedupe: `purchase-declined:${p.id}`,
      })
    } else if ((p.status === "paid" || p.status === "owed") && p.captured !== p.held) {
      const less = p.captured < p.held
      await addNotice(db, p.accountId, {
        kind: "purchase-different",
        values: {
          ...base,
          usd: formatUsd(p.captured),
          change: less
            ? t("notice.change.less", { back: formatUsd(p.held - p.captured) })
            : t("notice.change.more", { more: formatUsd(p.captured - p.held) }),
        },
        href,
        dedupe: `purchase-different:${p.id}`,
      })
    } else if ((p.status === "refunded" || p.status === "reclaimed") && p.held > 0n) {
      // a hold the shop never charged comes back at its date: told like a refund
      await addNotice(db, p.accountId, {
        kind: "purchase-refunded",
        values: { ...base, usd: formatUsd(p.refunded > 0n ? p.refunded : p.held - p.captured) },
        href,
        dedupe: `purchase-refunded:${p.id}`,
      })
    }
  }
}

/**
 * Money in: test dollars that reached an account from anyone but Uchi's own contracts (their refunds and returns
 * are told by the payment or the purchase), read from the indexer's transfers of the last 10 minutes. Nothing from
 * before a deletion comes back (the account's history watermark).
 */
export async function moneyInNotices(db: Db, now = Date.now()): Promise<void> {
  const since = BigInt(Math.floor((now - 10 * 60_000) / 1000))
  // an invoice's dollars are told by its own "paid" notice (S06b D-S06b-7)
  const ours = [
    addresses.billEscrow,
    addresses.cardHolds,
    addresses.allowances,
    addresses.invoices,
  ].map((a) => a.toLowerCase() as Hex)
  const rows = await db
    .select({
      id: tokenTransfer.id,
      value: tokenTransfer.value,
      timestamp: tokenTransfer.timestamp,
      accountId: account.id,
      historyFrom: account.historyFrom,
    })
    .from(tokenTransfer)
    .innerJoin(account, eq(account.address, tokenTransfer.to))
    .where(
      and(
        gt(tokenTransfer.timestamp, since),
        notInArray(tokenTransfer.from, ours),
        eq(account.kind, "passkey"),
      ),
    )
  for (const tr of rows) {
    const { accountId, historyFrom } = tr
    if (historyFrom && Number(tr.timestamp) * 1000 < historyFrom.getTime()) continue
    await addNotice(db, accountId, {
      kind: "received",
      values: { usd: formatUsd(tr.value) },
      href: "/activity?tab=money",
      dedupe: `received:${tr.id}`,
    })
  }
}
