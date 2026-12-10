/**
 * Invoices, the pure part (acceptance/S06b.md D-S06b-3, D-S06b-9): line totals and the total as bigint base units,
 * the checks the form and the API share, the due date in Lagos, the reminder plan, the canonical snapshot the
 * passkey signs (one string: the browser, the server, the PDF and the contract hash the same bytes), and the state a
 * person reads. Nothing here touches the network.
 */
import {
  INVOICE_DUE_MAX_DAYS,
  INVOICE_LIMITS,
  INVOICE_REMINDER_DAYS,
  INVOICE_REMINDER_GAP_MS,
  INVOICE_REMINDER_HOUR_LAGOS,
  INVOICE_REMINDERS_MAX,
  INVOICE_TEST_PAST_DAYS,
  type InvoiceDueKind,
} from "@uchi/config"
import { lagosDate } from "./schedule.ts"

const DAY_MS = 86_400_000
const LAGOS_MS = 3_600_000

export type InvoiceLine = { description: string; quantity: number; unitPrice: bigint }

export type InvoiceForm = {
  from: { name: string; business?: string; address?: string }
  client: { name: string; email?: string; address?: string }
  lines: InvoiceLine[]
  due: { kind: InvoiceDueKind; date: string }
  note?: string
  reminders: boolean
}

export const lineTotal = (l: Pick<InvoiceLine, "quantity" | "unitPrice">) =>
  BigInt(l.quantity) * l.unitPrice

export const invoiceTotal = (lines: Pick<InvoiceLine, "quantity" | "unitPrice">[]) =>
  lines.reduce((sum, l) => sum + lineTotal(l), 0n)

/** Where a field's error shows, and its words' key. */
export type InvoiceFieldError = { field: string; code: string }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

/**
 * Every problem with a form, each in its own place (`lines.1.unitPrice`), plus the two refusals the graph names:
 * `invoice-no-lines` and `invoice-amount-range`.
 */
export function checkInvoice(f: InvoiceForm, today: string): InvoiceFieldError[] {
  const out: InvoiceFieldError[] = []
  const name = f.from.name.trim()
  if (!name) out.push({ field: "from.name", code: "required" })
  else if (name.length > INVOICE_LIMITS.nameMax) out.push({ field: "from.name", code: "too-long" })
  if ((f.from.business ?? "").length > INVOICE_LIMITS.nameMax)
    out.push({ field: "from.business", code: "too-long" })
  if ((f.from.address ?? "").length > INVOICE_LIMITS.addressMax)
    out.push({ field: "from.address", code: "too-long" })
  const client = f.client.name.trim()
  if (!client) out.push({ field: "client.name", code: "required" })
  else if (client.length > INVOICE_LIMITS.nameMax)
    out.push({ field: "client.name", code: "too-long" })
  const email = (f.client.email ?? "").trim()
  if (email && !EMAIL.test(email)) out.push({ field: "client.email", code: "email" })
  if ((f.client.address ?? "").length > INVOICE_LIMITS.addressMax)
    out.push({ field: "client.address", code: "too-long" })
  if (f.reminders && !email) out.push({ field: "client.email", code: "invoice-no-email" })

  const priced = f.lines.filter((l) => l.unitPrice > 0n)
  if (f.lines.length === 0 || priced.length === 0)
    out.push({ field: "lines", code: "invoice-no-lines" })
  if (f.lines.length > INVOICE_LIMITS.maxLines) out.push({ field: "lines", code: "too-many" })
  f.lines.forEach((l, i) => {
    const d = l.description.trim()
    if (!d) out.push({ field: `lines.${i}.description`, code: "required" })
    else if (d.length > INVOICE_LIMITS.descriptionMax)
      out.push({ field: `lines.${i}.description`, code: "too-long" })
    if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > INVOICE_LIMITS.maxQuantity)
      out.push({ field: `lines.${i}.quantity`, code: "quantity" })
    if (l.unitPrice <= 0n) out.push({ field: `lines.${i}.unitPrice`, code: "price" })
  })
  const total = invoiceTotal(f.lines)
  if (priced.length > 0 && (total < INVOICE_LIMITS.minTotal || total > INVOICE_LIMITS.maxTotal))
    out.push({ field: "total", code: "invoice-amount-range" })

  if ((f.note ?? "").length > INVOICE_LIMITS.noteMax) out.push({ field: "note", code: "too-long" })
  const due = dueDateOf(f.due, today)
  if (!due) out.push({ field: "due", code: "due-date" })
  return out
}

/** The due date (Lagos, YYYY-MM-DD) a chip or a picked date gives, counted from `today`; null if it isn't valid. */
export function dueDateOf(
  due: { kind: InvoiceDueKind; date: string },
  today: string,
): string | null {
  const base = Date.parse(`${today}T00:00:00Z`)
  if (Number.isNaN(base)) return null
  if (due.kind === "receipt") return today
  if (due.kind === "date") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due.date)) return null
    const d = Date.parse(`${due.date}T00:00:00Z`)
    if (
      Number.isNaN(d) ||
      d < base - INVOICE_TEST_PAST_DAYS * DAY_MS ||
      d > base + INVOICE_DUE_MAX_DAYS * DAY_MS
    )
      return null
    return due.date
  }
  return new Date(base + Number(due.kind) * DAY_MS).toISOString().slice(0, 10)
}

/** The end of the due date in Lagos (23:59:59), as unix seconds: the `dueAt` the passkey signs. */
export const dueAtOf = (date: string) =>
  Math.floor((Date.parse(`${date}T23:59:59Z`) - LAGOS_MS) / 1000)

/** 09:00 Lagos on a date, in ms. */
const nineOn = (date: string) =>
  Date.parse(`${date}T00:00:00Z`) + INVOICE_REMINDER_HOUR_LAGOS * 3_600_000 - LAGOS_MS

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)

/**
 * When reminders go (ms): 3 days before the due date, on it, 3 and 7 days after it; for "On receipt", 3 and 7 days
 * after sending. Only times after sending, at most four, never two within 24 h.
 */
export function reminderPlan(sentMs: number, dueDate: string, kind: InvoiceDueKind): number[] {
  const sentDate = lagosDate(sentMs)
  const times =
    kind === "receipt"
      ? INVOICE_REMINDER_DAYS.receipt.map((d) => nineOn(addDays(sentDate, d)))
      : INVOICE_REMINDER_DAYS.dated.map((d) => nineOn(addDays(dueDate, d)))
  const out: number[] = []
  for (const t of times) {
    if (t <= sentMs) continue
    const last = out.at(-1)
    if (last !== undefined && t - last < INVOICE_REMINDER_GAP_MS) continue
    if (out.length < INVOICE_REMINDERS_MAX) out.push(t)
  }
  return out
}

/** The paper, exactly as signed (version 1). Money as integer strings of base units. */
export type InvoiceSnapshot = {
  v: 1
  number: string
  issuer: string
  from: { name: string; business: string; address: string }
  to: { name: string; address: string }
  lines: { description: string; quantity: number; unitPrice: string }[]
  total: string
  currency: "tUSD8"
  issued: string
  due: string
  note: string
}

/** "0007" from 7. */
export const invoiceNumber = (n: number) => String(n).padStart(4, "0")

/**
 * The one canonical string the passkey signs (through `contentHash`): keys in this fixed order, every field present,
 * text trimmed. The client's email is never in it.
 */
export function canonicalSnapshot(a: {
  number: number
  issuer: string
  form: InvoiceForm
  issued: string
  due: string
}): string {
  const s: InvoiceSnapshot = {
    v: 1,
    number: invoiceNumber(a.number),
    issuer: a.issuer.toLowerCase(),
    from: {
      name: a.form.from.name.trim(),
      business: (a.form.from.business ?? "").trim(),
      address: (a.form.from.address ?? "").trim(),
    },
    to: { name: a.form.client.name.trim(), address: (a.form.client.address ?? "").trim() },
    lines: a.form.lines.map((l) => ({
      description: l.description.trim(),
      quantity: l.quantity,
      unitPrice: l.unitPrice.toString(),
    })),
    total: invoiceTotal(a.form.lines).toString(),
    currency: "tUSD8",
    issued: a.issued,
    due: a.due,
    note: (a.form.note ?? "").trim(),
  }
  return JSON.stringify(s)
}

/** The stored snapshot read back, or null when it isn't a version-1 snapshot. */
export function parseSnapshot(text: string): InvoiceSnapshot | null {
  try {
    const s = JSON.parse(text) as InvoiceSnapshot
    if (s.v !== 1 || !Array.isArray(s.lines)) return null
    // a snapshot is canonical only if writing it again gives the same bytes
    const again = JSON.stringify({
      v: 1,
      number: s.number,
      issuer: s.issuer,
      from: { name: s.from.name, business: s.from.business, address: s.from.address },
      to: { name: s.to.name, address: s.to.address },
      lines: s.lines.map((l) => ({
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
      })),
      total: s.total,
      currency: s.currency,
      issued: s.issued,
      due: s.due,
      note: s.note,
    })
    return again === text ? s : null
  } catch {
    return null
  }
}

/** The snapshot's own arithmetic holds: every line's price × quantity adds up to its total. */
export function snapshotAddsUp(s: InvoiceSnapshot): boolean {
  try {
    const total = s.lines.reduce((sum, l) => sum + BigInt(l.quantity) * BigInt(l.unitPrice), 0n)
    return total.toString() === s.total
  } catch {
    return false
  }
}

export type InvoiceState =
  | "draft"
  | "open"
  | "overdue"
  | "paying"
  | "paid"
  | "cancelled"
  | "refunded"

/** What a person reads for an invoice now. Overdue: past its due date and still open (still payable). */
export function invoiceState(
  row: {
    status: "draft" | "open" | "paid" | "cancelled" | "refunded"
    dueAt: Date | null
    leaseUntil: Date | null
  },
  now: number,
): InvoiceState {
  if (row.status !== "open") return row.status
  if (row.leaseUntil && row.leaseUntil.getTime() > now) return "paying"
  if (row.dueAt && row.dueAt.getTime() < now) return "overdue"
  return "open"
}

/** Whole days an invoice is past its due date (0 on the day). */
/** Calendar days past the due date in Lagos, as people count them: due Sat 5 Dec reads 5 days overdue on Thu 10. */
export const daysOverdue = (dueAt: Date, now: number) =>
  now <= dueAt.getTime()
    ? 0
    : Math.round(
        (Date.parse(`${lagosDate(now)}T00:00:00Z`) -
          Date.parse(`${lagosDate(dueAt.getTime())}T00:00:00Z`)) /
          DAY_MS,
      )
