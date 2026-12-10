/**
 * The monthly statement (A25, D-S06b-12): the month in Lagos time; its rows are Activity's own, every page of them,
 * each once (an invoice payment is its Money in row, named by its invoice); the balances at the start and the end
 * come from the indexer's tUSD8 transfers (everything in minus everything out up to each instant), and a month still
 * running is checked against the token's own `balanceOf`.
 */
import type { ActivityItem } from "@uchi/api"
import { formatUsd } from "@uchi/core"
import { type Db, tokenTransfer } from "@uchi/db"
import { t, tMaybe } from "@uchi/i18n"
import { and, eq, lt, or, sql } from "drizzle-orm"
import { activityAll } from "./activity.ts"
import type { Viewer } from "./auth.ts"
import { balanceOf } from "./chain.ts"

const LAGOS_MS = 3_600_000

export type StatementLine = {
  at: string
  what: string
  detail: string
  /** Signed base units: negative left the account. */
  usd: string
  status: string
  tx: string | null
}

export type Statement = {
  month: string
  from: string
  to: string
  name: string | null
  address: string
  opening: string
  closing: string
  moneyIn: string
  moneyOut: string
  lines: StatementLine[]
  /** A month still running: the closing balance read from tUSD8 itself, and whether the ledger agrees. */
  checked: { balance: string; agrees: boolean } | null
}

export const isMonth = (m: string) => /^20\d\d-(0[1-9]|1[0-2])$/.test(m)

/** The first instant of a Lagos month, in milliseconds. */
const monthStart = (m: string) => Date.parse(`${m}-01T00:00:00Z`) - LAGOS_MS
const nextMonth = (m: string) => {
  const [y, mo] = m.split("-").map(Number) as [number, number]
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`
}

/** tUSD8 in minus out for an address before an instant (milliseconds). */
async function balanceBefore(db: Db, address: string, before: number): Promise<bigint> {
  const a = address.toLowerCase() as `0x${string}`
  const [r] = await db
    .select({
      inn: sql<string>`coalesce(sum(case when ${tokenTransfer.to} = ${a} then ${tokenTransfer.value} else 0 end), 0)`,
      out: sql<string>`coalesce(sum(case when ${tokenTransfer.from} = ${a} then ${tokenTransfer.value} else 0 end), 0)`,
    })
    .from(tokenTransfer)
    .where(
      and(
        or(eq(tokenTransfer.to, a), eq(tokenTransfer.from, a)),
        lt(tokenTransfer.timestamp, BigInt(Math.floor(before / 1000))),
      ),
    )
  return BigInt(r?.inn ?? "0") - BigInt(r?.out ?? "0")
}

export async function statementOf(
  db: Db,
  v: Viewer,
  month: string,
  now = Date.now(),
): Promise<Statement | null> {
  if (!isMonth(month)) return null
  const start = monthStart(month)
  if (start > now) return null
  const end = monthStart(nextMonth(month))
  const running = end > now
  const last = new Date(end - LAGOS_MS - 1).toISOString().slice(0, 10)
  const [items, opening, closing] = await Promise.all([
    activityAll(db, v, { tab: "all", from: `${month}-01`, to: last }),
    balanceBefore(db, v.address, start),
    balanceBefore(db, v.address, running ? now + 60_000 : end),
  ])
  const lines = items.filter((i) => i.source !== "refusal").map(lineOf)
  let moneyIn = 0n
  let moneyOut = 0n
  for (const l of lines) {
    const u = BigInt(l.usd)
    if (u > 0n) moneyIn += u
    else moneyOut -= u
  }
  let checked: Statement["checked"] = null
  if (running) {
    const balance = await balanceOf(v.address).catch(() => null)
    if (balance !== null) checked = { balance: balance.toString(), agrees: balance === closing }
  }
  return {
    month,
    from: `${month}-01`,
    to: last,
    name: v.displayName ?? null,
    address: v.address,
    opening: opening.toString(),
    closing: closing.toString(),
    moneyIn: moneyIn.toString(),
    moneyOut: moneyOut.toString(),
    lines,
    checked,
  }
}

const biller = (id: string) => tMaybe(`biller.${id}`) ?? id

function lineOf(i: ActivityItem): StatementLine {
  if (i.source === "payment") {
    const p = i.payment
    // came back, or never left: the row stays, the dollars net to nothing
    const back = p.status === "refunded" || p.status === "reclaimed" || p.status === "not_funded"
    return {
      at: i.at,
      what: biller(p.serviceId),
      detail: `•••• ${p.numberLast4}${p.verifiedName ? ` · ${p.verifiedName}` : ""}`,
      usd: back ? "0" : `-${p.usd}`,
      status: tMaybe(`status.${p.status}`) ?? p.status,
      tx: p.held.tx ?? null,
    }
  }
  if (i.source === "purchase") {
    const p = i.purchase
    const spent = p.captured !== "0" ? p.captured : p.held
    const none = ["declined", "reclaimed", "refunded", "late_back"].includes(p.status)
    return {
      at: i.at,
      what: p.shop,
      detail: t("statement.card", { card: p.cardName }),
      usd: none ? "0" : `-${spent}`,
      status: tMaybe(`purchase.status.${p.status}`) ?? p.status,
      tx: p.holdTx,
    }
  }
  if (i.source === "send") {
    const s = i.send
    const inv = s.invoice
    return {
      at: i.at,
      what: inv
        ? t(inv.kind === "given-back" ? "activity.send.invoiceBack" : "activity.send.invoicePaid", {
            number: inv.number,
            name: inv.name,
          })
        : t("statement.send"),
      detail: t("statement.to", { to: s.to }),
      usd: s.status === "failed" ? "0" : `-${s.amount}`,
      status: tMaybe(`activity.send.${s.status}`) ?? s.status,
      tx: s.tx,
    }
  }
  if (i.source === "in") {
    const m = i.in
    const inv = m.invoice
    return {
      at: i.at,
      what: inv
        ? t(inv.kind === "given-back" ? "activity.in.invoiceBack" : "activity.in.invoice", {
            number: inv.number,
            name: inv.name,
          })
        : t("activity.in.title"),
      detail: t("statement.from", { from: m.from }),
      usd: m.usd,
      status: t("csv.received"),
      tx: m.tx,
    }
  }
  return { at: i.at, what: "", detail: "", usd: "0", status: "", tx: null }
}

export const statementUsd = (base: string, sign = false) => formatUsd(BigInt(base), { sign })
