/**
 * Uchi's card in an AI app's chat (MCP Apps, D-S05-12): a bill from its price to Delivered, a purchase with the AI
 * app's own card, or the allowance itself, followed live, with Stop. It reads only what Uchi's tools hand it: the view
 * as structured content, and a token or PINs in `_meta`, which the host gives the card but not the model. Links open
 * through the host. Built by scripts/build-mcp-card.mjs into one inlined page.
 */
import type { McpAllowance, McpBill, McpPurchase, McpStrip } from "@uchi/api"
import { AEVUM_EXPLORER_URL, currencyOf } from "@uchi/config"
import { formatBillAmount, formatUsd } from "@uchi/core"
import { t, tMaybe } from "@uchi/i18n"
import { BILLER_LOGO } from "../lib/biller-logos"
import { callTool, connect, openLink, type ToolResult, updateModelContext } from "./bridge"

type Refused = { ok: false; condition: string; copy: string; fix_url: string | null }
/** A Draft an AI app wrote (S06b): only the person's Face ID, in the app, sends it. */
type McpInvoice = {
  view: "invoice"
  status: "draft"
  client: string
  lines: { description: string; quantity: number; priceUsd: string; amountUsd: string }[]
  totalUsd: string
  due: string
  draftedBy: string
  reviewUrl: string
}
type View = McpBill | McpPurchase | McpAllowance | McpInvoice | Refused
type Secrets = {
  token?: string
  units?: string
  pin?: string
  cards?: { serial: string; pin: string }[]
}

const ORIGIN = (document.documentElement.dataset.origin ?? "").replace(/\/$/, "")
const root = document.getElementById("root") as HTMLElement

let view: View | null = null
let secrets: Secrets | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let stopping: "ask" | "sending" | null = null
let lastStage = ""

const esc = (s: string | null | undefined) =>
  (s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const usd = (units: string | null | undefined) => (units ? formatUsd(BigInt(units)) : "—")
const day = (at: string | null | undefined) =>
  at ? new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "—"
const clock = (at: string | null | undefined) =>
  at ? new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "—"
const tx = (hash: string) => `${AEVUM_EXPLORER_URL}/tx/${hash}`
const logo = (serviceId: string) => {
  const src = (BILLER_LOGO as Record<string, string>)[serviceId]
  return src
    ? `<img class="logo" alt="" src="${esc(ORIGIN + src)}">`
    : `<span class="logo" aria-hidden="true"></span>`
}
const link = (url: string, label: string, cls = "") =>
  `<button type="button" class="${cls}" data-open="${esc(url)}">${esc(label)} ↗</button>`

// ------------------------------------------------------------------ views

const FINAL = new Set(["delivered", "refunded", "refused", "expired", "cancelled", "not_funded"])
/** Stages where no dollars left the account: no receipt, and nobody "paid". */
const UNPAID = new Set(["quote", "link", "paying", "refused", "expired", "cancelled", "not_funded"])
const STEPS = ["quote", "paying", "held", "delivered"] as const

function steps(stage: string): string {
  const at =
    stage === "quote" || stage === "link"
      ? 0
      : // a refusal or an unfunded bill stops at paying: nothing was held; only a refund comes after a hold
        stage === "paying" || stage === "refused" || stage === "not_funded"
        ? 1
        : stage === "held" || stage === "delivering" || stage === "refunding"
          ? 2
          : 3
  const bad = stage === "refused" || stage === "refunded" || stage === "not_funded"
  return `<ol class="steps">${STEPS.map((s, i) => {
    const cls =
      bad && i === at
        ? "bad"
        : i < at || (i === at && FINAL.has(stage))
          ? "done"
          : i === at
            ? "now"
            : ""
    const word = i === at && bad ? t(`mcp.stage.${stage}` as never) : t(`mcp.stage.${s}` as never)
    return `<li class="${cls}">${esc(word.split(":")[0]?.split("·")[0]?.trim())}</li>`
  }).join("")}</ol>`
}

function pill(stage: string): string {
  const word = esc(
    t(`mcp.stage.${stage}` as never)
      .split(":")[0]
      ?.split("·")[0]
      ?.trim(),
  )
  if (stage === "delivered") return `<span class="pill good">${word}</span>`
  if (stage === "refused" || stage === "not_funded" || stage === "refunded")
    return `<span class="pill bad">${word}</span>`
  if (FINAL.has(stage)) return `<span class="pill">${word}</span>`
  return `<span class="pill"><span class="dot"></span>${word}</span>`
}

/** Who is acting, under what: "Paid by …" only once dollars moved; before that (or when nothing moved) a plain label. */
type Who = "paid" | "bought" | "bill" | "card"
function strip(s: McpStrip | null, who: Who): string {
  if (!s) return ""
  if (s.state === "stopped" || s.state === "stopping")
    return `<footer class="strip"><span><span class="who">${esc(
      s.state === "stopping" ? t("mcpCard.stopping") : t("mcpCard.stopped"),
    )}</span><br><span class="nums">${esc(t("mcpCard.allowance", { app: s.appName }))}</span></span>${
      s.state === "stopped"
        ? `<span class="links">${s.revokeTx ? link(tx(s.revokeTx), t("mcpCard.onAevum"), "plain") : ""}${link(
            s.allowanceUrl,
            t("mcpCard.allowAgain"),
            "plain",
          )}</span>`
        : ""
    }</footer>`
  if (s.state !== "active") return ""
  const nums = [
    t("mcpCard.used", { spent: usd(s.spent ?? "0"), cap: usd(s.cap) }),
    t("mcpCard.resets", { date: day(s.resetAt) }),
    t("mcpCard.ends", { date: day(s.endsAt) }),
  ].join(" · ")
  const words = {
    paid: t("mcpCard.paidBy", { app: s.appName }),
    bought: t("mcpCard.boughtBy", { app: s.appName }),
    bill: t("mcpCard.underAllowance", { app: s.appName }),
    card: t("mcpCard.itsCard", { app: s.appName }),
  }[who]
  return `<footer class="strip"><span><span class="who">${esc(words)}</span><br><span class="nums">${esc(nums)}</span></span>${stopControl(s.appName)}</footer>`
}

function stopControl(appName: string): string {
  if (stopping === "sending") return `<span class="nums">${esc(t("mcpCard.stopping"))}</span>`
  return `<button type="button" data-act="stop-ask" aria-label="${esc(t("mcpCard.stop"))}">${esc(
    t("mcpCard.stop"),
  )}</button>${stopping === "ask" ? "" : ""}${appName ? "" : ""}`
}

function stopAsk(appName: string): string {
  if (stopping !== "ask") return ""
  return `<div class="ask"><p class="line">${esc(t("mcpCard.stop.ask", { app: appName }))}</p><div class="actions"><button type="button" class="primary" data-act="stop">${esc(
    t("mcpCard.stop.yes"),
  )}</button><button type="button" data-act="stop-keep">${esc(t("mcpCard.stop.no"))}</button></div></div>`
}

function secretsBox(): string {
  if (!secrets) return ""
  const parts: string[] = []
  if (secrets.token)
    parts.push(
      `<div class="box"><span class="label">${esc(t("mcpCard.token"))}${secrets.units ? ` · ${esc(secrets.units)}` : ""}</span><span class="token">${esc(
        secrets.token,
      )}</span><div class="actions"><button type="button" data-copy="${esc(secrets.token)}">${esc(t("mcpCard.copy"))}</button></div></div>`,
    )
  const pins = secrets.cards?.map((c) => c.pin) ?? (secrets.pin ? [secrets.pin] : [])
  if (pins.length)
    parts.push(
      `<div class="box"><span class="label">${esc(t("mcpCard.pins"))}</span>${pins
        .map((p) => `<span class="token">${esc(p)}</span>`)
        .join("")}</div>`,
    )
  return parts.join("")
}

function billView(b: McpBill): string {
  const who = [
    `<span class="mono">•••• ${esc(b.numberLast4)}</span>`,
    b.holder ? esc(b.holder) : null,
  ]
    .filter(Boolean)
    .join(" · ")
  const app = b.strip?.appName ?? ""
  const lines: string[] = []
  if (b.stage === "quote" && b.coverage)
    lines.push(
      `<p class="line">${esc(
        b.coverage.covered
          ? t("mcpCard.covered", { app, left: usd(b.coverage.left) })
          : t("mcpCard.notCovered", { app }),
      )}</p>`,
    )
  if (b.stage === "quote" && b.expiresAt)
    lines.push(
      `<p class="line mute">${esc(t("mcpCard.priceUntil", { time: clock(b.expiresAt) }))}</p>`,
    )
  if (b.reason) lines.push(`<p class="line mute">“${esc(b.reason)}”</p>`)
  if (b.refusal) {
    const copy = esc(
      tMaybe(`condition.${b.refusal.condition}`, { app, ...shown(b.refusal.values) }) ??
        b.refusal.condition,
    )
    lines.push(
      `<div class="box bad"><span class="label">${esc(t("mcpCard.refusals"))}</span><p class="line">${copy}</p><div class="actions">${
        b.refusal.txHash ? link(tx(b.refusal.txHash), t("mcpCard.onAevum")) : ""
      }${b.strip ? link(b.strip.allowanceUrl, t("mcpCard.fix"), "plain") : ""}</div></div>`,
    )
  }
  const links: string[] = []
  if (b.payUrl)
    links.push(
      link(
        b.payUrl,
        b.stage === "refused" ? t("mcpCard.payYourself") : t("mcpCard.payLink"),
        "primary",
      ),
    )
  const hash = b.refundTx ?? b.releaseTx ?? b.fundTx
  if (hash && !b.refusal) links.push(link(tx(hash), t("mcpCard.onAevum")))
  if (b.receiptUrl && b.paymentId && !UNPAID.has(b.stage))
    links.push(link(b.receiptUrl, t("mcpCard.receipt")))
  return `<article class="sheet"><div class="body">
    <header class="row">${logo(b.serviceId)}<div class="grow"><p class="title">${esc(b.serviceName)}${
      b.plan ? ` · ${esc(b.plan)}` : ""
    }</p><p class="sub">${who}</p></div>${pill(b.stage)}</header>
    <div class="amount"><span class="naira">${esc(formatBillAmount(BigInt(b.kobo), currencyOf(b.serviceId)))}</span><span class="usd">${esc(usd(b.usd))}</span></div>
    ${steps(b.stage)}
    ${lines.join("")}
    ${secretsBox()}
    ${stopAsk(app)}
    ${links.length ? `<div class="actions">${links.join("")}</div>` : ""}
    <p class="foot"><span>${esc(t("mcpCard.test"))}</span></p>
  </div>${strip(b.strip, UNPAID.has(b.stage) ? "bill" : "paid")}</article>`
}

/** A refusal's numbers as people read them: base units as dollars, Unix seconds as a day. */
function shown(values: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(values)) {
    if (/^\d{10}$/.test(v)) out[k] = day(new Date(Number(v) * 1000).toISOString())
    else if (/^\d+$/.test(v) && k !== "kind") out[k] = usd(v)
    else out[k] = v
  }
  return out
}

function declineWords(reason: string, values: Record<string, string>): string {
  const v = shown(values)
  if (values.kind) v.kind = tMaybe(`card.kindShort.${values.kind}`) ?? values.kind
  v.date ??= "—"
  return tMaybe(`decline.${reason}`, v) ?? reason
}

// the web's icons for the five kinds of shop (lucide: repeat, shopping-basket, utensils-crossed, car, store)
const KIND_ICON = [
  '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  '<path d="m15 11-1 9"/><path d="m19 11-4-7"/><path d="M2 11h20"/><path d="m3.5 11 1.6 7.4a2 2 0 0 0 2 1.6h9.8a2 2 0 0 0 2-1.6l1.7-7.4"/><path d="M4.5 15.5h15"/><path d="m5 11 4-7"/><path d="m9 11 1 9"/>',
  '<path d="m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8"/><path d="M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0zm0 0 7 7"/><path d="m2.1 21.8 6.4-6.3"/><path d="m19 5-7 7"/>',
  '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  '<path d="M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5"/><path d="M17.774 10.31a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.77-3.248l2.889-4.184A2 2 0 0 1 7 2h10a2 2 0 0 1 1.653.873l2.895 4.192a2.5 2.5 0 0 1-3.774 3.244"/><path d="M4 10.95V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.05"/>',
] as const
const kindIcon = (kind: number) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${
    KIND_ICON[kind] ?? KIND_ICON[4]
  }</svg>`

function purchaseView(p: McpPurchase): string {
  const status = p.decline ? "declined" : p.status
  const word = esc(tMaybe(`pstatus.${status}`) ?? status)
  const live = status === "deciding" || status === "held"
  const pillHtml =
    status === "declined"
      ? `<span class="pill bad">${word}</span>`
      : status === "paid"
        ? `<span class="pill good">${word}</span>`
        : `<span class="pill">${live ? `<span class="dot"></span>` : ""}${word}</span>`
  const amount =
    status === "paid" ? p.captured : p.decline ? p.asked : p.held !== "0" ? p.held : p.asked
  const lines: string[] = []
  if (p.reason) lines.push(`<p class="line mute">“${esc(p.reason)}”</p>`)
  if (p.decline)
    lines.push(
      `<div class="box bad"><span class="label">${esc(
        p.refusalTx ? t("mcpCard.declinedOnAevum") : t("pstatus.declined"),
      )}</span><p class="line">${esc(
        declineWords(p.decline.reason, p.decline.values),
      )}</p><div class="actions">${p.refusalTx ? link(tx(p.refusalTx), t("mcpCard.onAevum")) : ""}${
        p.strip ? link(p.strip.allowanceUrl, t("mcpCard.fix"), "plain") : ""
      }</div></div>`,
    )
  const links = p.holdTx
    ? `<div class="actions">${link(tx(p.holdTx), t("mcpCard.onAevum"))}</div>`
    : ""
  const kind = tMaybe(`card.kind.${p.shopKind}`) ?? ""
  return `<article class="sheet"><div class="body">
    <header class="row"><span class="logo kind" aria-hidden="true">${kindIcon(p.shopKind)}</span><div class="grow"><p class="title">${esc(p.shop)}</p><p class="sub">${esc(kind)}${
      p.last4 ? ` · <span class="mono">•••• ${esc(p.last4)}</span>` : ""
    }</p></div>${pillHtml}</header>
    <div class="amount"><span class="naira">${esc(usd(amount))}</span>${
      p.decidedMs !== null && !p.decline
        ? `<span class="usd">${esc(t("mcpCard.heldIn", { s: (p.decidedMs / 1000).toFixed(1) }))}</span>`
        : ""
    }</div>
    ${lines.join("")}
    ${stopAsk(p.strip?.appName ?? "")}
    ${links}
    <p class="foot"><span>${esc(t("mcpCard.test"))}</span></p>
  </div>${strip(p.strip, status === "declined" || status === "deciding" ? "card" : "bought")}</article>`
}

function allowanceView(a: McpAllowance): string {
  const live = a.state === "active"
  const header = `<header class="row"><div class="grow"><p class="label">${esc(
    t("mcpCard.allowance", { app: a.appName }),
  )}</p></div>${
    live
      ? `<span class="pill good">${esc(tMaybe("allowance.state.active") ?? "")}</span>`
      : a.state === "stopping"
        ? `<span class="pill"><span class="dot"></span>${esc(t("mcpCard.stopping"))}</span>`
        : `<span class="pill">${esc(a.state === "none" ? "—" : t("mcpCard.stopped"))}</span>`
  }</header>`
  if (!live && a.state !== "stopping") {
    return `<article class="sheet"><div class="body">${header}<p class="sentence">${esc(
      a.state === "none" ? t("mcpCard.none", { app: a.appName }) : t("mcpCard.stopped"),
    )}</p><div class="actions">${link(a.connectUrl, t("mcpCard.connect", { app: a.appName }), "primary")}${
      a.revokeTx ? link(tx(a.revokeTx), t("mcpCard.onAevum")) : ""
    }</div></div></article>`
  }
  const cap = BigInt(a.cap ?? "0")
  const spent = BigInt(a.spent ?? "0")
  const pct = cap > 0n ? Number((spent * 100n) / cap) : 0
  const bills = a.bills
    .map(
      (b) =>
        `<li>${logo(b.serviceId)}<div class="grow"><p class="title">${esc(b.label)}</p><p class="sub"><span class="mono">•••• ${esc(
          b.numberLast4,
        )}</span>${b.holder ? ` · ${esc(b.holder)}` : ""}</p></div></li>`,
    )
    .join("")
  const refusals = a.refusals
    .slice(0, 3)
    .map(
      (r) =>
        `<li><div class="grow"><p class="line">${esc(
          r.kind === "card"
            ? declineWords(r.condition, r.values)
            : (tMaybe(`condition.${r.condition}`, { app: a.appName, ...shown(r.values) }) ??
                r.condition),
        )}</p><p class="sub">${esc(day(r.createdAt))}</p></div>${r.txHash ? link(tx(r.txHash), t("mcpCard.onAevum"), "plain") : ""}</li>`,
    )
    .join("")
  const kinds = a.card
    ? new Intl.ListFormat(undefined, { type: "conjunction" }).format(
        a.card.shopKinds.map((k) => tMaybe(`card.kindShort.${k}`) ?? String(k)),
      )
    : null
  return `<article class="sheet"><div class="body">
    ${header}
    <div class="amount"><span class="naira">${esc(usd(a.left))}</span><span class="usd">${esc(
      t("mcpCard.used", { spent: usd(a.spent ?? "0"), cap: usd(a.cap) }),
    )}</span></div>
    <div class="bar" role="img" aria-label="${esc(t("mcpCard.used", { spent: usd(a.spent ?? "0"), cap: usd(a.cap) }))}"><span style="width:${Math.min(100, pct)}%"></span></div>
    <p class="line mute">${esc(t("mcpCard.left", { left: usd(a.left), date: day(a.resetAt) }))} · ${esc(
      t("mcpCard.ends", { date: day(a.endsAt) }),
    )}</p>
    <div><p class="label">${esc(t("mcpCard.bills"))}</p><ul class="list">${bills}</ul></div>
    ${kinds ? `<p class="line">${esc(t("mcpCard.cardKinds", { kinds }))}</p>` : ""}
    ${refusals ? `<div><p class="label">${esc(t("mcpCard.refusals"))}</p><ul class="list">${refusals}</ul></div>` : ""}
    ${stopAsk(a.appName)}
    <div class="actions">${stopping === "sending" ? `<span class="mute">${esc(t("mcpCard.stopping"))}</span>` : `<button type="button" class="primary" data-act="stop-ask">${esc(t("mcpCard.stop"))}</button>`}${link(a.allowanceUrl, t("mcpCard.manage"), "plain")}</div>
    <p class="foot"><span>${esc(t("mcpCard.test"))}</span>${a.approveTx ? link(tx(a.approveTx), t("mcpCard.onAevum"), "plain") : ""}</p>
  </div></article>`
}

function invoiceView(v: McpInvoice): string {
  const lines = v.lines
    .map(
      (l) =>
        `<li><div class="grow"><p class="title">${esc(l.description)}</p><p class="sub">${esc(
          `${l.quantity} × ${l.priceUsd}`,
        )}</p></div><span class="mono">${esc(l.amountUsd)}</span></li>`,
    )
    .join("")
  const due = new Date(`${v.due}T00:00:00Z`).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })
  return `<article class="sheet"><div class="body">
    <header class="row"><div class="grow"><p class="label">${esc(t("mcpCard.invoice.label", { client: v.client }))}</p></div><span class="pill">${esc(t("mcpCard.invoice.draft"))}</span></header>
    <div class="amount"><span class="naira">${esc(v.totalUsd)}</span><span class="usd">${esc(t("mcpCard.invoice.due", { due }))}</span></div>
    <ul class="list">${lines}</ul>
    <p class="line">${esc(t("mcpCard.invoice.sentence", { app: v.draftedBy }))}</p>
    <div class="actions">${link(v.reviewUrl, t("mcpCard.invoice.review"), "primary")}</div>
    <p class="foot"><span>${esc(t("mcpCard.invoice.test"))}</span></p>
  </div></article>`
}

function refusedView(r: Refused): string {
  return `<article class="sheet"><div class="body"><p class="sentence">${esc(r.copy)}</p>${
    r.fix_url ? `<div class="actions">${link(r.fix_url, t("mcpCard.fix"), "primary")}</div>` : ""
  }</div></article>`
}

function render() {
  if (!view) {
    root.innerHTML = `<article class="sheet"><div class="body"><p class="mute">${esc(t("mcpCard.loading"))}</p></div></article>`
    return
  }
  if ("ok" in view && view.ok === false) root.innerHTML = refusedView(view)
  else if ("view" in view && view.view === "bill") root.innerHTML = billView(view)
  else if ("view" in view && view.view === "purchase") root.innerHTML = purchaseView(view)
  else if ("view" in view && view.view === "allowance") root.innerHTML = allowanceView(view)
  else if ("view" in view && view.view === "invoice") root.innerHTML = invoiceView(view)
}

// ------------------------------------------------------------------ following it live

function textOf(result: ToolResult): string {
  return (result.content ?? [])
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "")
    .join("\n")
}

async function take(result: ToolResult) {
  if (!result.structuredContent) return
  view = result.structuredContent as unknown as View
  const s = result._meta?.secrets as Secrets | undefined
  if (s) secrets = s
  render()
  // the model hears when a bill lands or ends, so it can say so without being asked
  const stage =
    "view" in view
      ? view.view === "bill"
        ? view.stage
        : view.view === "purchase" || view.view === "invoice"
          ? view.status
          : view.state
      : "refused"
  if (lastStage && stage !== lastStage) {
    void updateModelContext(textOf(result)).catch(() => undefined)
  }
  lastStage = stage
  follow()
}

function follow() {
  if (timer) clearTimeout(timer)
  if (!view || !("view" in view)) return
  let next: { name: string; args: Record<string, unknown>; ms: number } | null = null
  if (view.view === "bill" && !FINAL.has(view.stage)) {
    const id = view.paymentId ?? view.quoteId ?? view.linkId
    if (id)
      next = {
        name: "order_status",
        args: { id },
        ms: view.stage === "quote" || view.stage === "link" ? 5000 : 2500,
      }
  } else if (
    view.view === "purchase" &&
    view.purchaseId &&
    (view.status === "deciding" || view.status === "held")
  ) {
    next = {
      name: "purchase_status",
      args: { purchaseId: view.purchaseId },
      ms: view.status === "deciding" ? 1500 : 5000,
    }
  } else if (view.view === "allowance" && view.state === "stopping") {
    next = { name: "allowance_view", args: {}, ms: 2000 }
  }
  if (!next) return
  const n = next
  timer = setTimeout(async () => {
    const r = await callTool(n.name, n.args).catch(() => null)
    if (r && !r.isError) await take(r)
    else follow()
  }, n.ms)
}

root.addEventListener("click", async (e) => {
  const el = (e.target as HTMLElement).closest("button") as HTMLButtonElement | null
  if (!el) return
  const open = el.dataset.open
  if (open) {
    openLink(open)
    return
  }
  const copy = el.dataset.copy
  if (copy) {
    await navigator.clipboard?.writeText(copy).catch(() => undefined)
    el.textContent = t("mcpCard.copied")
    return
  }
  const act = el.dataset.act
  if (act === "stop-ask") stopping = "ask"
  if (act === "stop-keep") stopping = null
  if (act === "stop") {
    stopping = "sending"
    render()
    const r = await callTool("allowance_stop", {}).catch(() => null)
    stopping = null
    if (r && !r.isError && r.structuredContent) {
      const a = r.structuredContent as unknown as McpAllowance
      // a bill or a purchase keeps its own view; its strip shows the allowance stopped
      if (
        view &&
        "view" in view &&
        (view.view === "bill" || view.view === "purchase") &&
        view.strip
      )
        view.strip = { ...view.strip, state: a.state === "none" ? "stopped" : a.state }
      else view = a
      void updateModelContext(textOf(r)).catch(() => undefined)
    }
  }
  render()
})

render()
void connect((r) => void take(r))
