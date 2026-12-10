import type { InvoiceDraftJSON, InvoicePaper } from "@uchi/api"
import { INVOICE_LIMITS } from "@uchi/config"
import {
  checkInvoice,
  dueDateOf,
  type InvoiceForm,
  lagosDate,
  parseUsd,
  reminderPlan,
} from "@uchi/core"

/** A line as the form holds it: the price as typed ("400", "400.5"), turned into base units only when read. */
export type FormLine = { key: string; description: string; quantity: string; price: string }
export type FormState = {
  from: { name: string; business: string; address: string }
  client: { name: string; email: string; address: string }
  lines: FormLine[]
  due: InvoiceDraftJSON["due"]
  note: string
  reminders: boolean
}

let n = 0
export const newLine = (): FormLine => ({
  key: `l${++n}`,
  description: "",
  quantity: "1",
  price: "",
})

/** A new invoice: the sender's details as on their last one, else their name. */
export const emptyForm = (
  name: string,
  last: { name: string; business: string; address: string } | null = null,
): FormState => ({
  from: last ?? { name, business: "", address: "" },
  client: { name: "", email: "", address: "" },
  lines: [newLine()],
  due: { kind: "14", date: "" },
  note: "",
  reminders: true,
})

const units = (price: string) => {
  const v = price.trim() ? parseUsd(price.trim()) : 0n
  return v === null ? -1n : v
}
const qty = (q: string) => (/^\d+$/.test(q.trim()) ? Number(q.trim()) : -1)

/** What the server saves: trimmed, prices in base units. */
export function draftOf(f: FormState): InvoiceDraftJSON {
  const email = f.client.email.trim().toLowerCase()
  return {
    from: {
      name: f.from.name.trim(),
      ...(f.from.business.trim() ? { business: f.from.business.trim() } : {}),
      ...(f.from.address.trim() ? { address: f.from.address.trim() } : {}),
    },
    client: {
      name: f.client.name.trim(),
      ...(email ? { email } : {}),
      ...(f.client.address.trim() ? { address: f.client.address.trim() } : {}),
    },
    lines: f.lines.slice(0, INVOICE_LIMITS.maxLines).map((l) => ({
      description: l.description.trim().slice(0, INVOICE_LIMITS.descriptionMax),
      quantity: Math.max(0, Math.min(INVOICE_LIMITS.maxQuantity, qty(l.quantity))),
      unitPrice: (units(l.price) < 0n ? 0n : units(l.price)).toString(),
    })),
    due: f.due,
    ...(f.note.trim() ? { note: f.note.trim().slice(0, INVOICE_LIMITS.noteMax) } : {}),
    reminders: f.reminders && Boolean(email),
  }
}

/** A saved draft back into the form. */
export function formOfDraft(d: InvoiceDraftJSON): FormState {
  return {
    from: { name: d.from.name, business: d.from.business ?? "", address: d.from.address ?? "" },
    client: { name: d.client.name, email: d.client.email ?? "", address: d.client.address ?? "" },
    lines: d.lines.length
      ? d.lines.map((l) => ({
          key: newLine().key,
          description: l.description,
          quantity: String(l.quantity),
          price: l.unitPrice === "0" ? "" : (Number(l.unitPrice) / 1e6).toFixed(2),
        }))
      : [newLine()],
    due: d.due,
    note: d.note ?? "",
    reminders: d.reminders,
  }
}

/** The checks the server runs before signing, here as the person types (field → code). */
export function errorsOf(f: FormState, now = Date.now()): Map<string, string> {
  const form: InvoiceForm = {
    from: f.from,
    client: f.client,
    lines: f.lines.map((l) => ({
      description: l.description,
      quantity: qty(l.quantity),
      unitPrice: units(l.price),
    })),
    due: f.due,
    note: f.note,
    // as the switch shows and the draft saves: with no email there are no reminders to ask an email for
    reminders: f.reminders && Boolean(f.client.email.trim()),
  }
  const out = new Map<string, string>()
  for (const e of checkInvoice(form, lagosDate(now)))
    if (!out.has(e.field)) out.set(e.field, e.code)
  return out
}

export const totalOf = (f: FormState) =>
  f.lines.reduce((s, l) => {
    const u = units(l.price)
    const q = qty(l.quantity)
    return u > 0n && q > 0 ? s + u * BigInt(q) : s
  }, 0n)

/** The paper as the client will see it, before it has a number or an issue date. */
export function previewPaper(
  f: FormState,
  issuer: string,
  next: string | null = null,
  now = Date.now(),
): InvoicePaper {
  const today = lagosDate(now)
  const lines = f.lines
    .filter((l) => l.description.trim() || l.price.trim())
    .map((l) => {
      const u = units(l.price) < 0n ? 0n : units(l.price)
      const q = Math.max(0, qty(l.quantity))
      return {
        description: l.description.trim(),
        quantity: q,
        unitPrice: u.toString(),
        amount: (u * BigInt(q)).toString(),
      }
    })
  return {
    // the number it will most likely get; signing fixes the real one
    number: next,
    issuer: issuer.toLowerCase(),
    from: {
      name: f.from.name.trim(),
      business: f.from.business.trim(),
      address: f.from.address.trim(),
    },
    to: { name: f.client.name.trim(), address: f.client.address.trim() },
    lines,
    total: lines.reduce((s, l) => s + BigInt(l.amount), 0n).toString(),
    issued: null,
    due: dueDateOf(f.due, today) ?? today,
    note: f.note.trim(),
  }
}

/** The reminders' dates if it were sent now (09:00 Lagos each), for the switch's line. */
export function reminderDates(f: FormState, now = Date.now()): number[] {
  const due = dueDateOf(f.due, lagosDate(now))
  return due ? reminderPlan(now, due, f.due.kind) : []
}
