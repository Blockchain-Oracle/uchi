/**
 * Activity in full (acceptance/S06.md D-S06-8, Codex #14): payments (the account's own and the ones family paid on
 * its links), card purchases, sends, money in (from the indexer) and AI apps' refused bills, as rows of one shape.
 * Everything is filtered on the server by one predicate per source, used alike for the rows, the tab counts and the
 * CSV: tab, search (digits match any part of the number; words match a saved bill's name, a biller, a shop, an
 * address), kind, who paid and dates. Pages are keyset pages ordered by (time, source, id), the cursor bound to its
 * filters. Nothing before a deletion's watermark is shown.
 */
import type {
  AccountRefusalView,
  ActivityItem,
  ActivityPage,
  ActivityTab,
  ActivityWho,
  InvoiceRef,
  MoneyInView,
} from "@uchi/api"
import { ACTIVITY_TABS } from "@uchi/api"
import { addresses } from "@uchi/chain"
import { currencyOf } from "@uchi/config"
import { formatUsd, invoiceNumber, parseSnapshot } from "@uchi/core"
import {
  account,
  agentAllowance,
  agentRefusal,
  card,
  type Db,
  invoice,
  oauthGrant,
  payLink,
  payment,
  purchase,
  purchaseStep,
  quote,
  savedBill,
  tokenTransfer,
  userOp,
} from "@uchi/db"
import { messages, t, tMaybe } from "@uchi/i18n"
import { and, desc, eq, inArray, notInArray, or, type SQL, sql } from "drizzle-orm"
import { refusalCondition } from "./agents.ts"
import type { Viewer } from "./auth.ts"
import { heldBy, holdsOf, purchaseView } from "./cards.ts"
import { sha256Hex } from "./crypto.ts"
import { publicPayment } from "./payments.ts"
import { sendView } from "./send.ts"

export type ActivityFilter = {
  tab: ActivityTab
  q?: string | undefined
  who?: ActivityWho | undefined
  kind?: string | undefined
  from?: string | undefined
  to?: string | undefined
}

type Source = "in" | "payment" | "purchase" | "refusal" | "send"
type Cursor = { at: string; s: Source; id: string; f: string }

const PAGE = 30
const OPEN = ["signing", "held", "sent", "taking_longer", "unresolved", "refunding"] as const
const NEVER = sql`false`

const filterKey = (f: ActivityFilter) =>
  sha256Hex(
    JSON.stringify([f.tab, f.q ?? "", f.who ?? "", f.kind ?? "", f.from ?? "", f.to ?? ""]),
  ).slice(0, 16)

function readCursor(raw: string | undefined, f: ActivityFilter): Cursor | null {
  if (!raw) return null
  try {
    const c = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Cursor
    // a cursor from other filters would skip or repeat rows: it starts again from the top
    return c.f === filterKey(f) ? c : null
  } catch {
    return null
  }
}
const writeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString("base64url")

/** Rows of one source after the cursor, in (time desc, source desc, id desc) order. */
function after(s: Source, at: SQL, id: SQL, c: Cursor | null): SQL {
  if (!c) return sql`true`
  const t0 = sql`${c.at}::timestamptz`
  if (s < c.s) return sql`${at} <= ${t0}`
  if (s > c.s) return sql`${at} < ${t0}`
  return sql`(${at}, ${id}) < (${t0}, ${c.id})`
}

/** Service ids whose biller name contains the words (Activity's search by "ikeja", "dstv"). */
function billersMatching(q: string): string[] {
  const needle = q.toLowerCase()
  return Object.entries(messages)
    .filter(([k, v]) => k.startsWith("biller.") && v.toLowerCase().includes(needle))
    .map(([k]) => k.slice("biller.".length))
}

// the day's bound in Lagos (UTC+1); the offset is typed, or Postgres can't tell date + int from date + interval
const day = (d: string, end = false) => sql`(${d}::date + ${end ? 1 : 0}::int) - interval '1 hour'`

function dates(at: SQL, f: ActivityFilter): SQL[] {
  // dates are Lagos days
  return [
    ...(f.from ? [sql`${at} >= ${day(f.from)}`] : []),
    ...(f.to ? [sql`${at} < ${day(f.to, true)}`] : []),
  ]
}

// ------------------------------------------------------------------ each source's predicate

function paymentWhere(v: Viewer, f: ActivityFilter, since: Date | null, tab: ActivityTab): SQL {
  const mineLinks = sql`${payment.linkId} in (select ${payLink.id} from ${payLink} where ${payLink.ownerAccountId} = ${v.accountId})`
  const at = sql`date_trunc('milliseconds', ${payment.createdAt})`
  const parts: SQL[] = [
    sql`${payment.status} <> 'not_funded'`,
    sql`(${payment.accountId} = ${v.accountId} or ${mineLinks})`,
    ...(since ? [sql`${payment.createdAt} >= ${since.toISOString()}::timestamptz`] : []),
    ...dates(at, f),
  ]
  if (f.kind) parts.push(BILLISH.has(f.kind) ? sql`${payment.kind} = ${f.kind}` : NEVER)
  if (f.who === "you")
    parts.push(
      sql`${payment.accountId} = ${v.accountId} and ${payment.agentAllowanceId} is null and ${payment.autoTopupId} is null`,
    )
  if (f.who === "family") parts.push(sql`${payment.accountId} <> ${v.accountId} and ${mineLinks}`)
  if (f.who === "ai") parts.push(sql`${payment.agentAllowanceId} is not null`)
  if (f.who === "auto") parts.push(sql`${payment.autoTopupId} is not null`)
  if (f.who === "holder") parts.push(NEVER)
  if (f.q) {
    const q = f.q
    const digits = q.replace(/\D/g, "")
    if (digits.length > 0 && digits.length === q.replace(/\s/g, "").length) {
      parts.push(
        sql`(${payment.numberLast4} like ${`%${digits}%`} or exists (select 1 from ${quote} where ${quote.id} = ${payment.quoteId} and ${quote.ask}->>'number' like ${`%${digits}%`}))`,
      )
    } else {
      const billers = billersMatching(q)
      parts.push(
        sql`(${payment.verifiedName} ilike ${`%${q}%`} or ${
          billers.length ? inArray(payment.serviceId, billers) : NEVER
        } or exists (select 1 from ${savedBill} join ${quote} on ${quote.id} = ${payment.quoteId} where ${savedBill.accountId} = ${v.accountId} and ${savedBill.serviceId} = ${payment.serviceId} and ${savedBill.number} = ${quote.ask}->>'number' and ${savedBill.label} ilike ${`%${q}%`}))`,
      )
    }
  }
  if (tab === "onway") parts.push(inArray(payment.status, [...OPEN]))
  if (tab === "card" || tab === "money") parts.push(NEVER)
  if (tab === "links") parts.push(sql`${payment.linkId} is not null`)
  if (tab === "refunded") parts.push(inArray(payment.status, ["refunded", "reclaimed"]))
  return sql.join(parts, sql` and `)
}

const BILLISH = new Set(["electricity", "airtime", "data", "tv", "exam", "airtime-abroad"])

function purchaseWhere(v: Viewer, f: ActivityFilter, since: Date | null, tab: ActivityTab): SQL {
  const at = sql`date_trunc('milliseconds', ${purchase.createdAt})`
  const shared = sql`exists (select 1 from app.card_share s where s.card_id = ${purchase.cardId} and s.claimed_at is not null and s.claimed_at <= ${purchase.createdAt} and (s.ended_at is null or ${purchase.createdAt} <= s.ended_at))`
  const parts: SQL[] = [
    eq(purchase.accountId, v.accountId),
    ...(since ? [sql`${purchase.createdAt} >= ${since.toISOString()}::timestamptz`] : []),
    ...dates(at, f),
  ]
  if (f.kind && f.kind !== "card") parts.push(NEVER)
  if (f.who === "you") parts.push(sql`not ${shared} and ${card.agentGrantId} is null`)
  if (f.who === "holder") parts.push(shared)
  if (f.who === "ai") parts.push(sql`${card.agentGrantId} is not null`)
  if (f.who === "family" || f.who === "auto") parts.push(NEVER)
  if (f.q)
    parts.push(sql`(${purchase.shop} ilike ${`%${f.q}%`} or ${card.name} ilike ${`%${f.q}%`})`)
  if (tab === "onway") parts.push(inArray(purchase.status, ["deciding", "held", "paid_some_held"]))
  if (tab === "links" || tab === "money") parts.push(NEVER)
  if (tab === "refunded")
    parts.push(inArray(purchase.status, ["refunded", "reclaimed", "late_back"]))
  return sql.join(parts, sql` and `)
}

function sendWhere(v: Viewer, f: ActivityFilter, since: Date | null, tab: ActivityTab): SQL {
  const at = sql`date_trunc('milliseconds', ${userOp.createdAt})`
  const parts: SQL[] = [
    eq(userOp.accountId, v.accountId),
    // an invoice paid with Face ID is dollars out to its sender, like a send (S06b)
    inArray(userOp.purpose, ["send", "invoice-pay"]),
    inArray(userOp.status, ["sending", "included", "failed"]),
    ...(since ? [sql`${userOp.createdAt} >= ${since.toISOString()}::timestamptz`] : []),
    ...dates(at, f),
  ]
  if (f.kind && f.kind !== "send") parts.push(NEVER)
  if (f.who && f.who !== "you") parts.push(NEVER)
  if (f.q) parts.push(sql`${userOp.sendTo} ilike ${`%${f.q}%`}`)
  if (tab === "onway") parts.push(eq(userOp.status, "sending"))
  if (tab === "card" || tab === "links" || tab === "refunded") parts.push(NEVER)
  return sql.join(parts, sql` and `)
}

const ours = () =>
  [addresses.billEscrow, addresses.cardHolds, addresses.allowances].map(
    (a) => a.toLowerCase() as `0x${string}`,
  )

function inWhere(v: Viewer, f: ActivityFilter, since: Date | null, tab: ActivityTab): SQL {
  const at = sql`to_timestamp(${tokenTransfer.timestamp})`
  const parts: SQL[] = [
    eq(tokenTransfer.to, v.address.toLowerCase() as `0x${string}`),
    notInArray(tokenTransfer.from, ours()),
    ...(since ? [sql`${at} >= ${since.toISOString()}::timestamptz`] : []),
    ...dates(at, f),
  ]
  if (f.kind && f.kind !== "in") parts.push(NEVER)
  if (f.who) parts.push(NEVER)
  if (f.q) parts.push(sql`${tokenTransfer.from} ilike ${`%${f.q}%`}`)
  if (tab !== "all" && tab !== "money") parts.push(NEVER)
  return sql.join(parts, sql` and `)
}

function refusalWhere(v: Viewer, f: ActivityFilter, since: Date | null, tab: ActivityTab): SQL {
  const at = sql`date_trunc('milliseconds', ${agentRefusal.createdAt})`
  const parts: SQL[] = [
    eq(agentRefusal.accountId, v.accountId),
    // a refused card purchase is already its own Declined row
    eq(agentRefusal.kind, "bill"),
    sql`${agentRefusal.errorName} <> 'aevum-late'`,
    ...(since ? [sql`${agentRefusal.createdAt} >= ${since.toISOString()}::timestamptz`] : []),
    ...dates(at, f),
  ]
  if (f.kind && !BILLISH.has(f.kind)) parts.push(NEVER)
  if (f.who && f.who !== "ai") parts.push(NEVER)
  if (f.q) {
    const digits = f.q.replace(/\D/g, "")
    parts.push(
      digits.length > 0
        ? sql`${agentRefusal.asked}->>'numberLast4' like ${`%${digits.slice(-4)}%`}`
        : sql`${oauthGrant.appName} ilike ${`%${f.q}%`}`,
    )
  }
  if (tab !== "all") parts.push(NEVER)
  return sql.join(parts, sql` and `)
}

// ------------------------------------------------------------------ rows, counts, pages

async function watermark(db: Db, accountId: string) {
  const [a] = await db
    .select({ at: account.historyFrom })
    .from(account)
    .where(eq(account.id, accountId))
  return a?.at ?? null
}

type Keyed = { s: Source; id: string; at: string; key: string }

async function keysOf(
  db: Db,
  v: Viewer,
  f: ActivityFilter,
  since: Date | null,
  c: Cursor | null,
  limit: number,
): Promise<Keyed[]> {
  const ms = (col: SQL) =>
    sql<string>`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
  const pAt = sql`date_trunc('milliseconds', ${payment.createdAt})`
  const uAt = sql`date_trunc('milliseconds', ${purchase.createdAt})`
  const sAt = sql`date_trunc('milliseconds', ${userOp.createdAt})`
  const iAt = sql`to_timestamp(${tokenTransfer.timestamp})`
  const rAt = sql`date_trunc('milliseconds', ${agentRefusal.createdAt})`
  const [p, u, s, i, r] = await Promise.all([
    db
      .select({ id: payment.id, at: ms(pAt) })
      .from(payment)
      .where(and(paymentWhere(v, f, since, f.tab), after("payment", pAt, sql`${payment.id}`, c)))
      .orderBy(desc(pAt), desc(payment.id))
      .limit(limit),
    db
      .select({ id: purchase.id, at: ms(uAt) })
      .from(purchase)
      .innerJoin(card, eq(card.id, purchase.cardId))
      .where(and(purchaseWhere(v, f, since, f.tab), after("purchase", uAt, sql`${purchase.id}`, c)))
      .orderBy(desc(uAt), desc(purchase.id))
      .limit(limit),
    db
      .select({ id: userOp.hash, at: ms(sAt) })
      .from(userOp)
      .where(and(sendWhere(v, f, since, f.tab), after("send", sAt, sql`${userOp.hash}`, c)))
      .orderBy(desc(sAt), desc(userOp.hash))
      .limit(limit),
    db
      .select({ id: tokenTransfer.id, at: ms(iAt) })
      .from(tokenTransfer)
      .where(and(inWhere(v, f, since, f.tab), after("in", iAt, sql`${tokenTransfer.id}`, c)))
      .orderBy(desc(iAt), desc(tokenTransfer.id))
      .limit(limit),
    db
      .select({ id: sql<string>`${agentRefusal.id}::text`, at: ms(rAt) })
      .from(agentRefusal)
      .innerJoin(agentAllowance, eq(agentAllowance.id, agentRefusal.agentAllowanceId))
      .innerJoin(oauthGrant, eq(oauthGrant.id, agentAllowance.grantId))
      .where(
        and(
          refusalWhere(v, f, since, f.tab),
          after("refusal", rAt, sql`${agentRefusal.id}::text`, c),
        ),
      )
      .orderBy(desc(rAt), desc(agentRefusal.id))
      .limit(limit),
  ])
  const tag = (src: Source, rows: { id: string; at: string }[]) =>
    rows.map((x) => ({ s: src, id: x.id, at: x.at, key: `${src}:${x.id}` }))
  return [
    ...tag("payment", p),
    ...tag("purchase", u),
    ...tag("send", s),
    ...tag("in", i),
    ...tag("refusal", r),
  ]
    .sort((a, b) =>
      a.at !== b.at
        ? a.at < b.at
          ? 1
          : -1
        : a.s !== b.s
          ? a.s < b.s
            ? 1
            : -1
          : a.id < b.id
            ? 1
            : -1,
    )
    .slice(0, limit)
}

async function countsOf(db: Db, v: Viewer, f: ActivityFilter, since: Date | null) {
  const n = sql<number>`count(*)::int`
  const per = await Promise.all(
    ACTIVITY_TABS.map(async (tab) => {
      const [a, b, c, d, e] = await Promise.all([
        db
          .select({ n })
          .from(payment)
          .where(paymentWhere(v, f, since, tab)),
        db
          .select({ n })
          .from(purchase)
          .innerJoin(card, eq(card.id, purchase.cardId))
          .where(purchaseWhere(v, f, since, tab)),
        db
          .select({ n })
          .from(userOp)
          .where(sendWhere(v, f, since, tab)),
        db
          .select({ n })
          .from(tokenTransfer)
          .where(inWhere(v, f, since, tab)),
        db
          .select({ n })
          .from(agentRefusal)
          .innerJoin(agentAllowance, eq(agentAllowance.id, agentRefusal.agentAllowanceId))
          .innerJoin(oauthGrant, eq(oauthGrant.id, agentAllowance.grantId))
          .where(refusalWhere(v, f, since, tab)),
      ])
      return [tab, [a, b, c, d, e].reduce((sum, x) => sum + (x[0]?.n ?? 0), 0)] as const
    }),
  )
  return Object.fromEntries(per) as Record<ActivityTab, number>
}

/** The views behind a page of keys, in the keys' order. */
async function itemsOf(db: Db, v: Viewer, keys: Keyed[]): Promise<ActivityItem[]> {
  const ids = (s: Source) => keys.filter((k) => k.s === s).map((k) => k.id)
  const [pays, buys, sends, ins, refusals] = await Promise.all([
    ids("payment").length
      ? db
          .select({
            p: payment,
            q: quote,
            by: oauthGrant.appName,
            linkOwner: payLink.ownerAccountId,
            payer: account.displayName,
          })
          .from(payment)
          .innerJoin(quote, eq(quote.id, payment.quoteId))
          .innerJoin(account, eq(account.id, payment.accountId))
          .leftJoin(agentAllowance, eq(agentAllowance.id, payment.agentAllowanceId))
          .leftJoin(oauthGrant, eq(oauthGrant.id, agentAllowance.grantId))
          .leftJoin(payLink, eq(payLink.id, payment.linkId))
          .where(inArray(payment.id, ids("payment")))
      : [],
    ids("purchase").length
      ? db
          .select({ p: purchase, c: card })
          .from(purchase)
          .innerJoin(card, eq(card.id, purchase.cardId))
          .where(inArray(purchase.id, ids("purchase")))
      : [],
    ids("send").length
      ? db
          .select()
          .from(userOp)
          .where(inArray(userOp.hash, ids("send")))
      : [],
    ids("in").length
      ? db
          .select({
            id: tokenTransfer.id,
            from: tokenTransfer.from,
            value: tokenTransfer.value,
            tx: tokenTransfer.tx,
            timestamp: tokenTransfer.timestamp,
          })
          .from(tokenTransfer)
          .where(inArray(tokenTransfer.id, ids("in")))
      : [],
    ids("refusal").length
      ? db
          .select({ r: agentRefusal, appName: oauthGrant.appName, grantId: oauthGrant.id })
          .from(agentRefusal)
          .innerJoin(agentAllowance, eq(agentAllowance.id, agentRefusal.agentAllowanceId))
          .innerJoin(oauthGrant, eq(oauthGrant.id, agentAllowance.grantId))
          .where(inArray(sql`${agentRefusal.id}::text`, ids("refusal")))
      : [],
  ])
  const steps = buys.length
    ? await db
        .select()
        .from(purchaseStep)
        .where(
          inArray(
            purchaseStep.purchaseId,
            buys.map((b) => b.p.id),
          ),
        )
    : []
  const holds = await holdsOf(db, [...new Set(buys.map((b) => b.c.id))])
  const { invoiceSends, invoiceIns } = await invoiceRefs(db, v, sends, ins)
  const out: ActivityItem[] = []
  for (const k of keys) {
    if (k.s === "payment") {
      const r = pays.find((x) => x.p.id === k.id)
      if (!r) continue
      const familyPaid = r.p.accountId !== v.accountId
      out.push({
        source: "payment",
        key: k.key,
        at: k.at,
        payment: {
          ...publicPayment(r.p, r.q),
          verifiedName: r.p.verifiedName,
          by: r.by,
          auto: r.p.autoTopupId !== null,
          family: familyPaid ? (r.payer ?? t("notice.someone")) : null,
        },
      })
    } else if (k.s === "purchase") {
      const r = buys.find((x) => x.p.id === k.id)
      if (!r) continue
      out.push({
        source: "purchase",
        key: k.key,
        at: k.at,
        purchase: purchaseView(
          r.p,
          r.c,
          steps.filter((s) => s.purchaseId === r.p.id),
          heldBy(holds, r.p),
        ),
      })
    } else if (k.s === "send") {
      const r = sends.find((x) => x.hash === k.id)
      if (r) {
        const ref = invoiceSends.get(r.hash)
        out.push({
          source: "send",
          key: k.key,
          at: k.at,
          send: { ...sendView(r), ...(ref ? { invoice: ref } : {}) },
        })
      }
    } else if (k.s === "in") {
      const r = ins.find((x) => x.id === k.id)
      if (r) {
        const view: MoneyInView = {
          id: r.id,
          from: r.from,
          usd: r.value.toString(),
          tx: r.tx,
          createdAt: new Date(Number(r.timestamp) * 1000).toISOString(),
          ...(invoiceIns.get(r.tx.toLowerCase())
            ? { invoice: invoiceIns.get(r.tx.toLowerCase()) }
            : {}),
        }
        out.push({ source: "in", key: k.key, at: k.at, in: view })
      }
    } else {
      const r = refusals.find((x) => x.r.id === k.id)
      if (!r) continue
      const view: AccountRefusalView = {
        id: r.r.id,
        kind: r.r.kind,
        ...refusalCondition(r.r.errorName, r.r.args, r.appName),
        asked: r.r.asked,
        txHash: r.r.txHash,
        createdAt: r.r.createdAt.toISOString(),
        appName: r.appName,
        grantId: r.grantId,
      }
      out.push({ source: "refusal", key: k.key, at: k.at, refusal: view })
    }
  }
  return out
}

/** Which sends paid or gave back an invoice, and which dollars in an invoice brought (S06b). */
async function invoiceRefs(
  db: Db,
  v: Viewer,
  sends: (typeof userOp.$inferSelect)[],
  ins: { from: string; tx: string }[],
) {
  const invoiceSends = new Map<string, InvoiceRef>()
  const invoiceIns = new Map<string, InvoiceRef>()
  const subjects = sends
    .map((s) => ({
      hash: s.hash,
      id:
        s.purpose === "invoice-pay"
          ? s.subject
          : s.subject?.startsWith("invoice:")
            ? s.subject.slice(8)
            : null,
      paid: s.purpose === "invoice-pay",
    }))
    .filter((x): x is { hash: string; id: string; paid: boolean } => Boolean(x.id))
  const fromInvoices = ins.filter((i) => i.from.toLowerCase() === addresses.invoices.toLowerCase())
  if (!subjects.length && !fromInvoices.length) return { invoiceSends, invoiceIns }
  const rows = await db
    .select({
      id: invoice.id,
      number: invoice.number,
      snapshot: invoice.snapshot,
      paidTx: invoice.paidTx,
      accountId: invoice.accountId,
    })
    .from(invoice)
    .where(
      or(
        subjects.length
          ? inArray(
              invoice.id,
              subjects.map((x) => x.id),
            )
          : sql`false`,
        fromInvoices.length
          ? and(
              eq(invoice.accountId, v.accountId),
              inArray(
                invoice.paidTx,
                fromInvoices.map((i) => i.tx),
              ),
            )
          : sql`false`,
      ),
    )
  const nameOf = (snapshot: string | null, side: "from" | "to") => {
    const s = snapshot ? parseSnapshot(snapshot) : null
    return s ? (side === "from" ? s.from.business || s.from.name : s.to.name) : ""
  }
  for (const x of subjects) {
    const r = rows.find((y) => y.id === x.id)
    if (r?.number)
      invoiceSends.set(x.hash, {
        id: r.id,
        number: invoiceNumber(r.number),
        // paying: the sender's name; giving back: the client's
        name: nameOf(r.snapshot, x.paid ? "from" : "to"),
        kind: x.paid ? "paid" : "given-back",
      })
  }
  for (const r of rows)
    if (r.paidTx && r.number && r.accountId === v.accountId)
      invoiceIns.set(r.paidTx.toLowerCase(), {
        id: r.id,
        number: invoiceNumber(r.number),
        name: nameOf(r.snapshot, "to"),
        kind: "paid",
      })
  return { invoiceSends, invoiceIns }
}

/** One page of Activity with the tab counts (the counts use the same predicates as the rows). */
export async function activityPage(
  db: Db,
  v: Viewer,
  f: ActivityFilter,
  rawCursor?: string,
): Promise<ActivityPage> {
  const since = await watermark(db, v.accountId)
  const c = readCursor(rawCursor, f)
  const [keys, counts] = await Promise.all([
    keysOf(db, v, f, since, c, PAGE + 1),
    countsOf(db, v, f, since),
  ])
  const page = keys.slice(0, PAGE)
  const last = page[page.length - 1]
  return {
    items: await itemsOf(db, v, page),
    counts,
    next:
      keys.length > PAGE && last
        ? writeCursor({ at: last.at, s: last.s, id: last.id, f: filterKey(f) })
        : null,
  }
}

/** Every row Activity has for these filters, across all its pages, newest first (the statement's rows). */
export async function activityAll(db: Db, v: Viewer, f: ActivityFilter): Promise<ActivityItem[]> {
  const since = await watermark(db, v.accountId)
  const out: ActivityItem[] = []
  let c: Cursor | null = null
  for (let guard = 0; guard < 200; guard++) {
    const keys = await keysOf(db, v, f, since, c, 200)
    if (keys.length === 0) break
    out.push(...(await itemsOf(db, v, keys)))
    const last = keys[keys.length - 1]
    if (!last || keys.length < 200) break
    c = { at: last.at, s: last.s, id: last.id, f: filterKey(f) }
  }
  return out
}

/** A cell a spreadsheet won't run: one starting = + - @ (or a tab or a return) gets a leading quote (Codex #14). */
export function csvCell(value: string | number | null | undefined): string {
  let s = value === null || value === undefined ? "" : String(value)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Export: the same rows as Activity with these filters (every page), as CSV. */
export async function activityCsv(db: Db, v: Viewer, f: ActivityFilter): Promise<string> {
  const since = await watermark(db, v.accountId)
  const header = [
    t("csv.when"),
    t("csv.what"),
    t("csv.detail"),
    t("csv.by"),
    t("csv.amount"),
    t("csv.currency"),
    t("csv.dollars"),
    t("csv.status"),
    t("csv.onAevum"),
  ]
  const lines = [header.map(csvCell).join(",")]
  let c: Cursor | null = null
  for (let guard = 0; guard < 200; guard++) {
    const keys = await keysOf(db, v, f, since, c, 200)
    if (keys.length === 0) break
    for (const item of await itemsOf(db, v, keys)) lines.push(csvRow(item).map(csvCell).join(","))
    const last = keys[keys.length - 1]
    if (!last || keys.length < 200) break
    c = { at: last.at, s: last.s, id: last.id, f: filterKey(f) }
  }
  return `${lines.join("\r\n")}\r\n`
}

const biller = (id: string) => tMaybe(`biller.${id}`) ?? id
const dollars = (base: string | bigint) => formatUsd(BigInt(base)).replace(/^\$/, "")

/** Hundredths as a plain decimal ("1000.50"), never through a float. */
const plainAmount = (minor: bigint) =>
  `${minor / 100n}.${(minor % 100n).toString().padStart(2, "0")}`

function csvRow(i: ActivityItem): (string | number | null)[] {
  if (i.source === "payment") {
    const p = i.payment
    const by = p.by ?? (p.auto ? t("csv.auto") : (p.family ?? t("csv.you")))
    return [
      i.at,
      biller(p.serviceId),
      `•••• ${p.numberLast4}${p.verifiedName ? ` · ${p.verifiedName}` : ""}`,
      by,
      // the bill in its own currency, as a plain number a spreadsheet adds up, and that currency's code
      plainAmount(BigInt(p.kobo)),
      currencyOf(p.serviceId),
      dollars(p.usd),
      tMaybe(`status.${p.status}`) ?? p.status,
      p.held.tx ?? "",
    ]
  }
  if (i.source === "purchase") {
    const p = i.purchase
    return [
      i.at,
      p.shop,
      p.cardName,
      p.by ?? t("csv.you"),
      "",
      "",
      dollars(p.captured !== "0" ? p.captured : p.held),
      tMaybe(`purchase.status.${p.status}`) ?? p.status,
      p.holdTx ?? "",
    ]
  }
  if (i.source === "send")
    return [
      i.at,
      t("csv.send"),
      i.send.to,
      t("csv.you"),
      "",
      "",
      `-${dollars(i.send.amount)}`,
      i.send.status,
      i.send.tx ?? "",
    ]
  if (i.source === "in")
    return [i.at, t("csv.in"), i.in.from, "", "", "", dollars(i.in.usd), t("csv.received"), i.in.tx]
  return [
    i.at,
    t("csv.refused"),
    i.refusal.appName,
    i.refusal.appName,
    "",
    "",
    "",
    tMaybe(`condition.${i.refusal.condition}`, i.refusal.values) ?? i.refusal.condition,
    i.refusal.txHash ?? "",
  ]
}
