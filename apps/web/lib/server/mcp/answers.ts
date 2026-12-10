import "server-only"
import type { McpAllowance, McpBill, McpPurchase, McpRefusal, McpStrip } from "@uchi/api"
import { AEVUM_EXPLORER_URL, currencyOf } from "@uchi/config"
import { formatBillAmount, formatUsd } from "@uchi/core"
import { t, tMaybe } from "@uchi/i18n"
import { env } from "@uchi/services"

/**
 * What an AI app reads (D-S05-11): plain lines built field by field for the model and for hosts that draw no card,
 * the view itself as structured content for the card, and secrets (a token, a link's key) only in `_meta`, which
 * hosts hand to the card but not to the model (Codex #14). Provider text (names, shops) is data, cut short.
 */

const usd = (units: string | null) => (units === null ? "—" : formatUsd(BigInt(units)))
const day = (at: string | null) =>
  at
    ? new Date(at).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        timeZone: "Africa/Lagos",
      })
    : "—"
const clip = (s: string | null, n = 40) => (s ? s.replace(/[\r\n<>]/g, " ").slice(0, n) : null)
export const txUrl = (hash: string) => `${AEVUM_EXPLORER_URL}/tx/${hash}`

/** A condition in the product's words, its numbers filled in. */
export function conditionText(id: string, values: Record<string, string>): string {
  const shown: Record<string, string> = {}
  for (const [k, v] of Object.entries(values)) {
    if (/^\d+$/.test(v) && v.length > 10) shown[k] = `$${(Number(v) / 1e6).toFixed(2)}`
    else if (/^\d{10}$/.test(v)) shown[k] = day(new Date(Number(v) * 1000).toISOString())
    else shown[k] = clip(v, 60) ?? ""
  }
  return tMaybe(`condition.${id}`, shown) ?? id
}

function stripLines(s: McpStrip | null): string[] {
  if (s?.state !== "active") return []
  return [
    t("mcp.strip", {
      app: s.appName,
      spent: usd(s.spent ?? "0"),
      cap: usd(s.cap),
      reset: day(s.resetAt),
      ends: day(s.endsAt),
    }),
    t("mcp.strip.stop", { url: s.allowanceUrl }),
  ]
}

function refusalLines(r: McpRefusal | null): string[] {
  if (!r) return []
  return [
    // a card's refusal is a decline reason ("This card doesn't pay for travel"); a bill's falls through to its condition
    declineText(r.condition, r.values),
    ...(r.txHash ? [t("mcp.onAevum", { url: txUrl(r.txHash) })] : []),
  ]
}

export function billText(b: McpBill, appName: string): string {
  const who = b.holder ? ` · ${clip(b.holder)}` : ""
  const lines = [
    `${clip(b.serviceName)} •••• ${b.numberLast4}${who} · ${formatBillAmount(BigInt(b.kobo), currencyOf(b.serviceId))} (${usd(b.usd)})${b.plan ? ` · ${clip(b.plan)}` : ""}`,
    t(`mcp.stage.${b.stage}`),
  ]
  if (b.reason) lines.push(`“${clip(b.reason, 80)}”`)
  if (b.stage === "quote" && b.coverage) {
    lines.push(
      b.coverage.covered
        ? t("mcp.covered", { app: appName, left: usd(b.coverage.left) })
        : t("mcp.notCovered", { app: appName }),
    )
  }
  if (b.stage === "quote" && b.quoteId)
    lines.push(
      `quoteId ${b.quoteId}: call pay_bill with it and a short reason before ${b.expiresAt ?? "it expires"}.`,
    )
  if (b.payUrl) lines.push(t("mcp.payLink", { url: b.payUrl }))
  lines.push(...refusalLines(b.refusal))
  if (b.stage === "delivered" && (b.billKind === "electricity" || b.billKind === "exam"))
    lines.push(t("mcp.tokenOnCard"))
  if (b.receiptUrl) lines.push(t("mcp.receipt", { url: b.receiptUrl }))
  const tx = b.refundTx ?? b.releaseTx ?? b.fundTx
  if (tx && !b.refusal) lines.push(t("mcp.onAevum", { url: txUrl(tx) }))
  if (b.stage !== "quote") lines.push(...stripLines(b.strip))
  if (
    b.paymentId &&
    !["delivered", "refunded", "refused", "cancelled", "expired"].includes(b.stage)
  )
    lines.push(`Follow it with order_status { id: "${b.paymentId}" }.`)
  lines.push(t("mcp.testNetwork"))
  return lines.join("\n")
}

/** A card decline in the product's words ("This card doesn't pay for travel"). */
export function declineText(reason: string, values: Record<string, string>): string {
  const shown: Record<string, string> = { date: "—" }
  for (const [k, v] of Object.entries(values)) {
    if (k === "kind") shown.kind = tMaybe(`card.kindShort.${v}`) ?? v
    else if (k === "until" || k === "end")
      shown.date = day(new Date(Number(v) * 1000).toISOString())
    else if (/^\d+$/.test(v)) shown[k] = formatUsd(BigInt(v))
    else shown[k] = clip(v, 60) ?? ""
  }
  return tMaybe(`decline.${reason}`, shown) ?? conditionText(reason, values)
}

export function purchaseText(p: McpPurchase): string {
  const shop = clip(p.shop) ?? "—"
  const lines: string[] = []
  if (p.decline) {
    lines.push(t("mcp.purchase.declined", { shop }))
    lines.push(declineText(p.decline.reason, p.decline.values))
    if (p.refusalTx) lines.push(t("mcp.onAevum", { url: txUrl(p.refusalTx) }))
  } else if (p.status === "deciding") lines.push(t("mcp.purchase.deciding"))
  else if (p.status === "paid" || p.status === "paid_some_held")
    lines.push(t("mcp.purchase.paid", { captured: usd(p.captured), shop }))
  else if (p.status === "refunded")
    lines.push(t("mcp.purchase.refunded", { amount: usd(p.returned) }))
  else lines.push(t("mcp.purchase.held", { held: usd(p.held), shop }))
  if (p.holdTx) lines.push(t("mcp.onAevum", { url: txUrl(p.holdTx) }))
  if (p.reason) lines.push(`“${clip(p.reason, 80)}”`)
  if (p.purchaseId) lines.push(`purchaseId ${p.purchaseId}`)
  lines.push(...stripLines(p.strip), t("mcp.testNetwork"))
  return lines.join("\n")
}

export function allowanceText(a: McpAllowance, kindName: (k: number) => string): string {
  const lines: string[] = []
  if (a.state === "none") lines.push(t("mcp.allowance.none", { app: a.appName }))
  else if (a.state === "stopped" || a.state === "replaced" || a.state === "failed")
    lines.push(t("mcp.allowance.stopped", { app: a.appName }))
  else {
    const list = new Intl.ListFormat("en", { type: "conjunction" })
    lines.push(
      t("mcp.allowance.live", {
        app: a.appName,
        bills: list.format(a.bills.map((b) => `${clip(b.label)} (•••• ${b.numberLast4})`)),
        cap: usd(a.cap),
        period: t(`card.period.${a.period ?? "30d"}`),
        date: day(a.endsAt),
        left: usd(a.left),
      }),
    )
    if (a.card)
      lines.push(t("mcp.allowance.card", { kinds: list.format(a.card.shopKinds.map(kindName)) }))
  }
  for (const r of a.refusals.slice(0, 3)) lines.push(...refusalLines(r))
  if (a.state === "none" || a.state === "stopped")
    lines.push(t("mcp.connect", { app: a.appName, url: a.connectUrl }))
  lines.push(t("mcp.allowance.manage", { url: a.allowanceUrl }))
  return lines.join("\n")
}

/** Where a condition's fix lives, as a full link (the graph's `place` fixes, with the connection filled in). */
export function fixUrl(id: string, grantId: string | null): string | null {
  const app = env.appOrigin()
  if (id === "no-allowance" || id === "allowance-stopped" || id === "allowance-not-active")
    return grantId ? `${app}/connect?grant=${grantId}` : null
  if (
    [
      "allowance-exceeded",
      "over-max-per-spend",
      "lifetime-exceeded",
      "bill-not-in-allowance",
      "refused-budget-spent",
      "agent-no-card",
    ].includes(id)
  )
    return grantId ? `${app}/autopay/${grantId}` : null
  if (id === "not-enough-dollars") return `${app}/`
  if (id === "name-changed") return `${app}/bills`
  return null
}
