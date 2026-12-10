/**
 * People's emails (acceptance/S04.md D-S04-11): an address is optional, belongs to one thing (an account, a pay link
 * a signed-out person asked with, a payment a wallet made) and gets nothing until it is confirmed through the link we
 * send it. Delivered emails carry the token only to those owed it (D-S04-5). The worker sends what `email-queue.ts`
 * queued, rendered at send time in Uchi's paper look, through Resend with the row's id as the idempotency key.
 */
import { createHmac, timingSafeEqual } from "node:crypto"
import type { AddEmailResult, EmailView } from "@uchi/api"
import { APEX_DOMAIN, currencyOf, EMAIL_LIMITS, MINUTE, SUPPORT_EMAIL } from "@uchi/config"
import { formatBillAmount, formatNaira, formatUsd, maskName, numberKindOf } from "@uchi/core"
import { account, card, type Db, email, emailAddress, invoice, payLink, payment } from "@uchi/db"
import { localeTag, type MessageKey, t, tMaybe } from "@uchi/i18n"
import { and, desc, eq, inArray, isNull, lte, ne, sql } from "drizzle-orm"
import { raiseAlarm } from "./alarms.ts"
import { decrypt, encrypt, openJson, randomToken, sha256Hex } from "./crypto.ts"
import { confirmsLastHour, type EmailOwner, paymentEmailKind, queueEmail } from "./email-queue.ts"
import { env } from "./env.ts"
import { invoiceMailFacts } from "./invoices.ts"
import { inLang } from "./lang.ts"
import { type Actor, isOwner } from "./links.ts"
import { noticeWords } from "./notices.ts"

const CONFIRM_TTL_MS = 7 * 24 * 60 * MINUTE

/** One lowercase address, or null for anything that isn't one. */
export function normalizeEmail(raw: string): string | null {
  const a = raw.trim().toLowerCase()
  return a.length <= EMAIL_LIMITS.addressMax && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(a) ? a : null
}

/** May this actor give an address for this owner? An account's own, a link's asker, a payment's payer. */
async function mayOwn(db: Db, actor: Actor, o: EmailOwner): Promise<boolean> {
  if (o.kind === "account") return actor.viewer?.accountId === o.id
  if (o.kind === "link") {
    const [link] = await db.select().from(payLink).where(eq(payLink.id, o.id))
    return link ? isOwner(link, actor) : false
  }
  const [p] = await db
    .select({ accountId: payment.accountId, device: payment.payerDeviceId })
    .from(payment)
    .where(eq(payment.id, o.id))
  if (!p) return false
  return (
    (actor.viewer !== null && actor.viewer.accountId === p.accountId) ||
    (actor.device !== null && p.device === actor.device.id)
  )
}

/** The address an owner has now: the confirmed one, else the newest still waiting for its confirmation. */
export async function emailOf(db: Db, o: EmailOwner): Promise<EmailView> {
  const col =
    o.kind === "account"
      ? emailAddress.accountId
      : o.kind === "link"
        ? emailAddress.linkId
        : emailAddress.paymentId
  const rows = await db
    .select({ address: emailAddress.address, confirmedAt: emailAddress.confirmedAt })
    .from(emailAddress)
    .where(and(eq(col, o.id), isNull(emailAddress.removedAt)))
    .orderBy(desc(emailAddress.createdAt))
  const row = rows.find((r) => r.confirmedAt) ?? rows[0]
  return row ? { address: row.address, confirmed: row.confirmedAt !== null } : null
}

/** The address an owner has, for whoever may give one (`null` for anyone else, and for an owner with none). */
export async function emailFor(db: Db, actor: Actor, o: EmailOwner): Promise<EmailView> {
  return (await mayOwn(db, actor, o)) ? emailOf(db, o) : null
}

/** Gives an owner an address and sends it a confirmation link (three an hour per address at most). */
export async function addEmail(
  db: Db,
  actor: Actor,
  o: EmailOwner,
  raw: string,
  now = Date.now(),
): Promise<AddEmailResult> {
  const address = normalizeEmail(raw)
  if (!address) return { kind: "invalid" }
  if (!(await mayOwn(db, actor, o))) return { kind: "not-yours" }
  if ((await confirmsLastHour(db, address, now)) >= EMAIL_LIMITS.confirmsPerAddressPerHour)
    return { kind: "too-many" }
  const secret = randomToken()
  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(emailAddress)
      .values({
        address,
        accountId: o.kind === "account" ? o.id : null,
        linkId: o.kind === "link" ? o.id : null,
        paymentId: o.kind === "payment" ? o.id : null,
        confirmHash: sha256Hex(secret),
      })
      .returning({ id: emailAddress.id })
    if (!row) throw new Error("email address not saved")
    await queueEmail(tx, {
      addressId: row.id,
      kind: "confirm",
      ref: row.id,
      dedupe: `confirm:${row.id}`,
      data: { secret: encrypt(secret), why: o.kind },
    })
  })
  return { kind: "sent", address }
}

/** Removes every address an owner gave: nothing more is sent to them. */
export async function removeEmail(db: Db, actor: Actor, o: EmailOwner): Promise<boolean> {
  if (!(await mayOwn(db, actor, o))) return false
  const col =
    o.kind === "account"
      ? emailAddress.accountId
      : o.kind === "link"
        ? emailAddress.linkId
        : emailAddress.paymentId
  await db
    .update(emailAddress)
    .set({ removedAt: new Date() })
    .where(and(eq(col, o.id), isNull(emailAddress.removedAt)))
  return true
}

async function byConfirm(db: Db, secret: string, now: number) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(secret)) return null
  const [row] = await db
    .select()
    .from(emailAddress)
    .where(and(eq(emailAddress.confirmHash, sha256Hex(secret)), isNull(emailAddress.removedAt)))
  if (!row) return null
  if (!row.confirmedAt && row.createdAt.getTime() < now - CONFIRM_TTL_MS) return null
  return row
}

/** What the confirmation page shows before the button: the address, and whether it is already confirmed. */
export async function peekConfirm(db: Db, secret: string, now = Date.now()) {
  const row = await byConfirm(db, secret, now)
  return row ? { address: row.address, confirmed: row.confirmedAt !== null } : null
}

/**
 * Confirms an address (a button on our page, so a mail scanner opening the link confirms nothing). An older address
 * of the same owner is removed. A payment or link that already ended gets its email now.
 */
export async function confirmEmail(
  db: Db,
  secret: string,
  now = Date.now(),
): Promise<{ address: string } | null> {
  const row = await byConfirm(db, secret, now)
  if (!row) return null
  if (row.confirmedAt) return { address: row.address }
  await db.transaction(async (tx) => {
    await tx
      .update(emailAddress)
      .set({ confirmedAt: new Date(now) })
      .where(eq(emailAddress.id, row.id))
    const owner = row.accountId
      ? eq(emailAddress.accountId, row.accountId)
      : row.linkId
        ? eq(emailAddress.linkId, row.linkId)
        : eq(emailAddress.paymentId, row.paymentId ?? "")
    await tx
      .update(emailAddress)
      .set({ removedAt: new Date(now) })
      .where(and(owner, ne(emailAddress.id, row.id), isNull(emailAddress.removedAt)))
    const paymentId = row.paymentId
      ? row.paymentId
      : row.linkId
        ? ((
            await tx
              .select({ id: payLink.paymentId })
              .from(payLink)
              .where(eq(payLink.id, row.linkId))
          )[0]?.id ?? null)
        : null
    if (!paymentId) return
    const [p] = await tx
      .select({ id: payment.id, status: payment.status })
      .from(payment)
      .where(eq(payment.id, paymentId))
    const kind = p ? paymentEmailKind(p.status) : null
    if (p && kind)
      await queueEmail(tx, {
        addressId: row.id,
        kind,
        ref: p.id,
        dedupe: `${kind}:${p.id}:${row.id}`,
        data: {
          role: row.paymentId ? "payer" : "asker",
          why: row.paymentId ? "payment" : "link",
          status: p.status,
        },
      })
  })
  return { address: row.address }
}

const stopSig = (addressId: string) =>
  createHmac("sha256", env.secretsKey())
    .update(`email-stop:${addressId}`)
    .digest("base64url")
    .slice(0, 32)

const stopOk = (addressId: string, sig: string) => {
  const want = Buffer.from(stopSig(addressId))
  const got = Buffer.from(sig)
  return want.length === got.length && timingSafeEqual(want, got)
}

/** The stop link in every email: who it would stop, before the button. */
export async function peekStop(db: Db, addressId: string, sig: string) {
  if (!/^[0-9a-f-]{36}$/.test(addressId) || !stopOk(addressId, sig)) return null
  const [row] = await db
    .select({ address: emailAddress.address, removedAt: emailAddress.removedAt })
    .from(emailAddress)
    .where(eq(emailAddress.id, addressId))
  return row ? { address: row.address, stopped: row.removedAt !== null } : null
}

export async function stopEmail(db: Db, addressId: string, sig: string) {
  const row = await peekStop(db, addressId, sig)
  if (!row) return null
  await db
    .update(emailAddress)
    .set({ removedAt: new Date() })
    .where(and(eq(emailAddress.id, addressId), isNull(emailAddress.removedAt)))
  return { address: row.address }
}

// ── rendering ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Uchi's paper look, in what mail apps draw: tables, inline styles, system fonts, light only (DESIGN.md). */
const C = {
  paper: "#F2EFE9",
  card: "#FFFFFF",
  wash: "#E9E4DA",
  ink: "#161617",
  onInk: "#F2EFE9",
  body: "#454340",
  mute: "#66635E",
  rule: "#DDD7CC",
  delivered: "#1E7A4E",
  deliveredSurface: "#DBE9D4",
  refund: "#2F5DA8",
  refundSurface: "#DCE5F2",
  warning: "#5A3D00",
  warningSurface: "#F6E3B4",
} as const
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace"

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  )

type Tone = "delivered" | "refund" | "warning" | "wash"
type Block = { label: string; values: string[]; note?: string }
type Mail = {
  subject: string
  chip?: { label: string; tone: Tone }
  title: string
  amount?: string
  lines: string[]
  block?: Block
  cta: { label: string; url: string }
  secondary?: { label: string; url: string }
  foot: string[]
  stop?: { label: string; url: string }
  /** An invoice's email goes as "<sender> via Uchi", and replies reach the sender's confirmed address. */
  fromName?: string
  replyTo?: string
}

const TONES: Record<Tone, [string, string]> = {
  delivered: [C.deliveredSurface, C.delivered],
  refund: [C.refundSurface, C.refund],
  warning: [C.warningSurface, C.warning],
  wash: [C.wash, C.ink],
}

function html(m: Mail, siteOrigin: string): string {
  const chip = m.chip
    ? `<span style="display:inline-block;background:${TONES[m.chip.tone][0]};color:${TONES[m.chip.tone][1]};border-radius:999px;padding:5px 12px;font-size:13px;font-weight:600;line-height:16px">${esc(m.chip.label)}</span>`
    : ""
  const amount = m.amount
    ? `<div style="font-size:40px;line-height:44px;font-weight:600;letter-spacing:-1px;color:${C.ink};margin:14px 0 6px">${esc(m.amount)}</div>`
    : ""
  const lines = m.lines
    .map(
      (l) =>
        `<p style="margin:8px 0 0;font-size:15px;line-height:22px;color:${C.body}">${esc(l)}</p>`,
    )
    .join("")
  const block = m.block
    ? `<div style="margin-top:22px;background:${C.wash};border-radius:16px;padding:16px 20px"><div style="font-size:12px;line-height:16px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:${C.mute}">${esc(m.block.label)}</div>${m.block.values
        .map(
          (v) =>
            `<div style="margin-top:8px;font-family:${MONO};font-size:22px;line-height:28px;font-weight:600;letter-spacing:1px;color:${C.ink}">${esc(v)}</div>`,
        )
        .join(
          "",
        )}${m.block.note ? `<div style="margin-top:6px;font-size:14px;line-height:20px;color:${C.mute}">${esc(m.block.note)}</div>` : ""}</div>`
    : ""
  const secondary = m.secondary
    ? `<a href="${esc(m.secondary.url)}" style="margin-left:18px;font-size:14px;font-weight:600;color:${C.ink};text-decoration:underline">${esc(m.secondary.label)}</a>`
    : ""
  const foot = m.foot
    .map(
      (l) =>
        `<p style="margin:6px 0 0;font-size:13px;line-height:19px;color:${C.mute}">${esc(l)}</p>`,
    )
    .join("")
  const stop = m.stop
    ? `<p style="margin:10px 0 0;font-size:13px;line-height:19px"><a href="${esc(m.stop.url)}" style="color:${C.mute};text-decoration:underline">${esc(m.stop.label)}</a></p>`
    : ""
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"><title>${esc(m.subject)}</title></head>
<body style="margin:0;padding:0;background:${C.paper};font-family:${FONT};-webkit-font-smoothing:antialiased">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(m.lines[0] ?? m.title)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.paper}"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td style="padding:0 4px 18px"><a href="${esc(siteOrigin)}" style="text-decoration:none"><img src="${esc(siteOrigin)}/email/mark.png" width="28" height="28" alt="Uchi" style="vertical-align:middle;border:0;border-radius:8px"><span style="vertical-align:middle;margin-left:8px;font-size:20px;font-weight:700;letter-spacing:-0.5px;color:${C.ink}">uchi</span></a></td></tr>
<tr><td style="background:${C.card};border:1px solid ${C.rule};border-radius:24px;padding:30px 28px">
${chip}<h1 style="margin:${chip ? "14px" : "0"} 0 0;font-size:26px;line-height:32px;font-weight:600;letter-spacing:-0.5px;color:${C.ink}">${esc(m.title)}</h1>
${amount}${lines}${block}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:26px"><tr><td style="background:${C.ink};border-radius:999px"><a href="${esc(m.cta.url)}" style="display:inline-block;padding:13px 22px;font-size:15px;line-height:20px;font-weight:600;color:${C.onInk};text-decoration:none;white-space:nowrap">${esc(m.cta.label)}</a></td><td>${secondary}</td></tr></table>
</td></tr>
<tr><td style="padding:18px 6px 0">${foot}${stop}</td></tr>
</table></td></tr></table></body></html>`
}

function text(m: Mail): string {
  return [
    m.chip?.label,
    m.title,
    m.amount,
    ...m.lines,
    m.block
      ? `${m.block.label}:\n${m.block.values.join("\n")}${m.block.note ? `\n${m.block.note}` : ""}`
      : undefined,
    `${m.cta.label}: ${m.cta.url}`,
    m.secondary ? `${m.secondary.label}: ${m.secondary.url}` : undefined,
    "",
    ...m.foot,
    m.stop ? `${m.stop.label}: ${m.stop.url}` : undefined,
  ]
    .filter((l): l is string => l !== undefined)
    .join("\n\n")
}

const biller = (id: string) => tMaybe(`biller.${id}`) ?? id
const fours = (s: string) => s.replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ")
const when = (d: Date, dateOnly = false) =>
  `${new Intl.DateTimeFormat(localeTag(), {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(dateOnly ? {} : { hour: "2-digit", minute: "2-digit", hour12: false }),
    timeZone: "UTC",
  }).format(d)}${dateOnly ? "" : " UTC"}`
const PERIODS: Record<number, MessageKey> = {
  86400: "card.period.day",
  604800: "card.period.week",
  2592000: "card.period.30d",
}

type Row = typeof email.$inferSelect
type Address = typeof emailAddress.$inferSelect

/** The email a queued row becomes, from what is true now (a token is decrypted only here, only for its sender). */
async function render(db: Db, row: Row, a: Address): Promise<Mail | null> {
  const app = env.appOrigin()
  const site = env.siteOrigin()
  const why = (row.data?.why ?? (a.accountId ? "account" : a.linkId ? "link" : "payment")) as
    | "account"
    | "link"
    | "payment"
  const stop = {
    label: t("email.foot.stop"),
    url: `${app}/email/stop?a=${a.id}&s=${stopSig(a.id)}`,
  }
  const foot = [t(`email.foot.why.${why}`, { address: a.address }), t("email.foot.test")]

  if (row.kind === "confirm") {
    const secret = decrypt(row.data?.secret ?? "")
    return {
      subject: t("email.confirm.subject"),
      title: t("email.confirm.title"),
      lines: [t(`email.confirm.body.${why}`)],
      cta: { label: t("email.confirm.cta"), url: `${app}/email/confirm?t=${secret}` },
      foot: [t("email.confirm.ignore"), t("email.foot.test")],
    }
  }

  if (row.kind === "notice") {
    // a bell notice that also goes by email (acceptance/S06.md D-S06-16): the same words, its one button
    const kind = row.data?.kind ?? ""
    const { kind: _k, href, lang: _l, ...values } = row.data ?? {}
    const subject = tMaybe(`notice.${kind}.title`, values)
    if (!subject) return null
    const body = noticeWords(kind, values).body
    const warn = kind === "auto-needs" || kind === "device-added" || kind === "device-removed"
    return {
      subject,
      ...(warn ? { chip: { label: t("email.notice.check"), tone: "warning" as const } } : {}),
      title: subject,
      lines: [body ?? "", ...(kind.startsWith("device-") ? [t("email.notice.notYou")] : [])].filter(
        Boolean,
      ),
      cta: {
        label: tMaybe(`notice.${kind}.cta`) ?? t("email.notice.open"),
        url: `${app}${href ?? ""}`,
      },
      foot,
      ...(kind.startsWith("device-") ? {} : { stop }),
    }
  }

  if (
    row.kind === "invoice-sent" ||
    row.kind === "invoice-reminder" ||
    row.kind === "invoice-receipt"
  ) {
    // only for this address's own invoice, and never once it is paid or cancelled (re-checked on Aevum now)
    if (a.invoiceId !== row.ref) return null
    const f = await invoiceMailFacts(db, row.ref, row.kind)
    if (!f) return null
    const values = { name: f.from, first: f.first, number: f.number, usd: f.usd, due: f.due }
    const invoiceFoot = [
      t("email.invoice.foot", { name: f.from, address: a.address }),
      t("email.foot.test"),
    ]
    const stopThis = { label: t("email.invoice.stop"), url: stop.url }
    if (row.kind === "invoice-receipt")
      return {
        subject: t("email.invoice.receipt.subject", values),
        chip: { label: t("email.invoice.receipt.chip"), tone: "delivered" },
        title: t("email.invoice.receipt.title", values),
        amount: f.usd,
        lines: [t("email.invoice.receipt.body", { ...values, at: f.paidAt ?? "" })],
        cta: { label: t("email.invoice.receipt.cta"), url: `${app}/i/${row.ref}` },
        ...(f.tx ? { secondary: { label: t("email.invoice.aevum"), url: f.tx } } : {}),
        foot: [t("email.invoice.receipt.foot", { address: a.address }), t("email.foot.test")],
        fromName: f.from,
        ...(f.replyTo ? { replyTo: f.replyTo } : {}),
      }
    const reminder = row.kind === "invoice-reminder"
    const chip = reminder
      ? f.overdueDays > 0
        ? { label: t("email.invoice.chip.overdue", values), tone: "warning" as const }
        : f.dueToday
          ? { label: t("email.invoice.chip.today"), tone: "warning" as const }
          : { label: t("email.invoice.chip.due", { due: f.due }), tone: "wash" as const }
      : undefined
    return {
      subject: t(
        reminder ? "email.invoice.reminder.subject" : "email.invoice.sent.subject",
        values,
      ),
      ...(chip ? { chip } : {}),
      // a reminder says where the due date stands: "Invoice 0007 is 3 days overdue" (DESIGN.md § Invoice emails)
      title: reminder
        ? f.overdueDays > 0
          ? t(
              f.overdueDays === 1
                ? "email.invoice.reminder.overdueOne"
                : "email.invoice.reminder.overdue",
              {
                ...values,
                days: String(f.overdueDays),
              },
            )
          : f.dueToday
            ? t("email.invoice.reminder.today", values)
            : t("email.invoice.reminder.title", values)
        : t("email.invoice.sent.title", values),
      amount: f.usd,
      lines: [
        t(f.receipt ? "email.invoice.dueReceipt" : "email.invoice.dueOn", values),
        ...(f.note ? [f.note] : []),
        t("email.invoice.checked", values),
        ...(reminder ? [t("email.invoice.reminder.once")] : []),
      ],
      cta: { label: t("email.invoice.cta"), url: `${app}/i/${row.ref}` },
      foot: invoiceFoot,
      stop: stopThis,
      fromName: f.from,
      ...(f.replyTo ? { replyTo: f.replyTo } : {}),
    }
  }

  if (row.kind === "delivered" || row.kind === "refunded") {
    const [p] = await db.select().from(payment).where(eq(payment.id, row.ref))
    if (!p) return null
    const asker = row.data?.role === "asker"
    const name = biller(p.serviceId)
    const naira = formatBillAmount(p.kobo, currencyOf(p.serviceId))
    const numberKind = t(`pay.number.title.${numberKindOf(p.kind, p.serviceId)}`).toLowerCase()
    const last4 = p.number.slice(-4)
    const cta =
      p.linkId && (asker || why === "payment")
        ? { label: t(asker ? "email.cta.link" : "email.cta.payment"), url: `${app}/p/${p.linkId}` }
        : { label: t("email.cta.payment"), url: `${app}/payments/${p.id}` }
    const secondary = { label: t("email.cta.receipt"), url: `${site}/r/${p.receiptSlug}` }
    const holder = maskName(p.verifiedName)
    if (row.kind === "refunded")
      return {
        subject: t("email.refunded.subject", { biller: name, naira }),
        chip: { label: t(`status.${p.status}`), tone: "refund" },
        title: t("email.refunded.title"),
        amount: formatUsd(p.usd),
        lines: [
          t(asker ? "email.refunded.asked" : "email.refunded.body", {
            biller: name,
            usd: formatUsd(p.usd),
          }),
          `${name} · ${numberKind} •••• ${last4}${holder ? ` · ${holder}` : ""}`,
        ],
        cta,
        secondary,
        foot: [t("email.foot.promise"), ...foot],
        stop,
      }
    const secrets = p.secretsEnc ? openJson<Record<string, unknown>>(p.secretsEnc) : {}
    const token = typeof secrets.token === "string" ? secrets.token : null
    const voucher = typeof secrets.voucher === "string" ? secrets.voucher : null
    const pins = Array.isArray(secrets.cards)
      ? (secrets.cards as { pin: string }[]).map((c) => c.pin)
      : typeof secrets.pin === "string"
        ? [secrets.pin]
        : []
    const units = typeof secrets.units === "string" ? secrets.units : null
    const block: Block | undefined = token
      ? {
          label: t("email.delivered.token"),
          values: [fours(token)],
          ...(units ? { note: t("email.delivered.units", { units }) } : {}),
        }
      : voucher
        ? { label: t("email.delivered.voucher"), values: [voucher] }
        : pins.length
          ? { label: t("email.delivered.pins"), values: pins.map(fours) }
          : undefined
    return {
      subject: t("email.delivered.subject", { biller: name, naira }),
      chip: { label: t("status.delivered"), tone: "delivered" },
      title: t("email.delivered.title"),
      amount: naira,
      lines: [
        t("email.delivered.sent", { biller: name, numberKind, last4 }),
        ...(holder ? [holder] : []),
        ...(asker ? [t("email.delivered.asked")] : []),
        ...(p.status === "delivered_after_refund" ? [t("email.delivered.late")] : []),
      ],
      block,
      cta,
      secondary,
      foot: [t("email.foot.kept"), ...foot],
      stop,
    }
  }

  const [c] = await db.select().from(card).where(eq(card.id, row.ref))
  if (!c) return null
  const cardName = c.name
  const cta = { label: t("email.cta.card"), url: `${app}/card/${c.id}` }
  if (row.kind === "card-owed") {
    const usd = formatUsd(BigInt(row.data?.owed ?? "0"))
    return {
      subject: t("email.card.owed.subject", { usd, card: cardName }),
      chip: { label: t("email.card.owed.chip"), tone: "warning" },
      title: t("email.card.owed.subject", { usd, card: cardName }),
      lines: [t("email.card.owed.body", { usd })],
      cta: { label: t("email.card.owed.cta"), url: `${app}/card/${c.id}#owed` },
      foot,
      stop,
    }
  }
  if (row.kind === "card-ending") {
    const date = when(c.endsAt, true)
    return {
      subject: t("email.card.ending.subject", { card: cardName, date }),
      title: t("email.card.ending.subject", { card: cardName, date }),
      lines: [t("email.card.ending.body")],
      cta,
      foot,
      stop,
    }
  }
  const event = (row.data?.event ?? "frozen") as
    | "frozen"
    | "unfrozen"
    | "stopped"
    | "limit"
    | "details"
    | "shared"
    | "opened"
  const at = when(row.createdAt)
  const values = {
    card: cardName,
    at,
    cap: formatUsd(BigInt(row.data?.cap ?? c.capPerPeriod)),
    most: formatUsd(BigInt(row.data?.most ?? c.maxPerSpend)),
    period: t(PERIODS[Number(row.data?.period ?? c.period)] ?? "card.period.30d"),
    holder: row.data?.holder ?? "",
  }
  const subject = t(`email.card.${event}.subject`, values)
  return {
    subject,
    chip:
      event === "frozen" || event === "stopped"
        ? { label: t(`card.state.${event}`), tone: "wash" }
        : undefined,
    title: subject,
    lines: [
      event === "frozen" && row.data?.by === "uchi"
        ? t("email.card.frozen.uchi.body", {
            reason: row.data.reason ?? "",
            support: SUPPORT_EMAIL,
          })
        : t(
            event === "details" && values.holder
              ? "email.card.details.holder.body"
              : `email.card.${event}.body`,
            values,
          ),
      // "not you? freeze it" where freezing helps: not once it is frozen, working again or stopped
      ...(event === "frozen" || event === "unfrozen" || event === "stopped"
        ? []
        : [t("email.card.freeze")]),
    ],
    cta,
    foot,
    stop,
  }
}

/**
 * One email sent now, outside the queue: "Your account was deleted" goes before the address it goes to is erased
 * (acceptance/S06.md D-S06-12).
 */
export async function sendAccountDeletedEmail(to: string, address: string): Promise<boolean> {
  const key = env.resendKey()
  if (!key) return false
  const m: Mail = {
    subject: t("email.deleted.subject"),
    title: t("email.deleted.subject"),
    lines: [t("email.deleted.body", { address })],
    cta: { label: t("email.deleted.cta"), url: `${env.appOrigin()}/sign-in` },
    foot: [t("email.foot.test")],
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: `${t("email.from")} <hello@${APEX_DOMAIN}>`,
      to: [to],
      reply_to: SUPPORT_EMAIL,
      subject: m.subject,
      html: html(m, env.siteOrigin()),
      text: text(m),
      tags: [{ name: "kind", value: "account-deleted" }],
    }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null)
  return !!res?.ok
}

/**
 * The language an email goes in (acceptance/S07.md D-S07-11): its account's, an invoice's sender's, otherwise the
 * language of the request that queued it (a payer on a pay link), otherwise English.
 */
async function mailLang(db: Db, row: Row, a: Address): Promise<string | null> {
  let accountId = a.accountId
  if (!accountId && a.invoiceId) {
    const [inv] = await db
      .select({ accountId: invoice.accountId })
      .from(invoice)
      .where(eq(invoice.id, a.invoiceId))
    accountId = inv?.accountId ?? null
  }
  if (accountId) {
    const [acc] = await db
      .select({ lang: account.lang })
      .from(account)
      .where(eq(account.id, accountId))
    if (acc) return acc.lang
  }
  return row.data?.lang ?? null
}

/** A queued email as it would go out now (for checking the look locally; never sends). */
export async function previewEmail(db: Db, emailId: string) {
  const [row] = await db.select().from(email).where(eq(email.id, emailId))
  if (!row) return null
  const [a] = await db.select().from(emailAddress).where(eq(emailAddress.id, row.addressId))
  if (!a) return null
  return inLang(await mailLang(db, row, a), async () => {
    const m = await render(db, row, a)
    return m ? { subject: m.subject, html: html(m, env.siteOrigin()), text: text(m) } : null
  })
}

/** A person's name in a From header: no quotes, angle brackets, commas or line breaks, at most 60 characters. */
const headerName = (name: string) =>
  name
    .replace(/[\r\n"<>,;:\\@]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)

// ── sending ──────────────────────────────────────────────────────────────────────────────────────────────────────

const backoff = (attempts: number) => Math.min(attempts * attempts * 30_000, 30 * MINUTE)

/**
 * Every few seconds (worker): claims up to ten due emails (a two-minute lease, so a crash retries them), renders and
 * sends each. A removed or unconfirmed address is skipped; a send that keeps failing alarms the operator.
 */
export async function sendDueEmails(db: Db, now = Date.now()): Promise<number> {
  const key = env.resendKey()
  if (!key) return 0
  const due = db
    .select({ id: email.id })
    .from(email)
    .where(and(eq(email.status, "pending"), lte(email.nextAt, new Date(now))))
    .orderBy(email.nextAt)
    .limit(10)
    .for("update", { skipLocked: true })
  const claimed = await db
    .update(email)
    .set({ nextAt: new Date(now + 2 * MINUTE), attempts: sql`${email.attempts} + 1` })
    .where(inArray(email.id, due))
    .returning()
  let sent = 0
  for (const row of claimed) {
    const [a] = await db.select().from(emailAddress).where(eq(emailAddress.id, row.addressId))
    // an invoice's own address needs no confirmation: the sender typed it, for that invoice's emails only (D-S06b-8)
    const invoiceMail = row.kind.startsWith("invoice-") && a?.invoiceId === row.ref
    if (!a || a.removedAt || (row.kind !== "confirm" && !invoiceMail && !a.confirmedAt)) {
      await db.update(email).set({ status: "skipped" }).where(eq(email.id, row.id))
      continue
    }
    try {
      // rendered and addressed in the reader's language: every t() below, awaits included, reads in it
      const out = await inLang(await mailLang(db, row, a), async () => {
        const m = await render(db, row, a)
        return m
          ? {
              m,
              from: `${m.fromName ? t("email.invoice.from", { name: headerName(m.fromName) }) : t("email.from")} <hello@${APEX_DOMAIN}>`,
              html: html(m, env.siteOrigin()),
              text: text(m),
            }
          : null
      })
      if (!out) {
        await db.update(email).set({ status: "skipped" }).where(eq(email.id, row.id))
        continue
      }
      const { m } = out
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
          "idempotency-key": row.id,
        },
        body: JSON.stringify({
          from: out.from,
          to: [a.address],
          reply_to: m.replyTo ?? SUPPORT_EMAIL,
          subject: m.subject,
          html: out.html,
          text: out.text,
          tags: [{ name: "kind", value: row.kind }],
        }),
        signal: AbortSignal.timeout(10_000),
      })
      const body = (await res.json().catch(() => null)) as { id?: string; message?: string } | null
      if (!res.ok) throw new Error(`resend ${res.status}: ${body?.message ?? "no message"}`)
      await db
        .update(email)
        .set({ status: "sent", sentAt: new Date(), providerId: body?.id ?? null, error: null })
        .where(eq(email.id, row.id))
      sent++
    } catch (e) {
      const error = e instanceof Error ? e.message.slice(0, 300) : "send failed"
      const last = row.attempts >= EMAIL_LIMITS.attempts
      await db
        .update(email)
        .set(
          last
            ? { status: "failed", error }
            : { error, nextAt: new Date(now + backoff(row.attempts)) },
        )
        .where(eq(email.id, row.id))
      if (last)
        await raiseAlarm(db, "email-failed", `An email (${row.kind}) could not be sent: ${error}`, {
          subject: row.id,
        })
    }
  }
  return sent
}
