import {
  AEVUM_EXPLORER_URL,
  APP_ORIGIN,
  MCP_ENDPOINT,
  MCP_ORIGIN,
  SITE_ORIGIN,
  UCHI_CONTRACTS,
} from "@uchi/config"
import { t } from "@uchi/i18n"

/** Uchi for AI readers (llmstxt.org): what it is, the MCP address, what the tools do and how the allowance holds. */
export function GET() {
  const lines = [
    "# Uchi",
    "",
    `> ${t("holding.site.body")}`,
    "",
    `${t("holding.mcp.titleStart")} ${t("holding.mcp.titleEnd")} ${t("holding.mcp.body")}`,
    "",
    `## ${t("guide.address")}`,
    "",
    `- MCP (Streamable HTTP, OAuth 2.1): ${MCP_ENDPOINT}`,
    `- Claude Code plugin marketplace: ${MCP_ORIGIN}/marketplace.json`,
    `- ${t("guide.how")}: ${MCP_ORIGIN}`,
    "",
    `## ${t("guide.can.title")}`,
    "",
    ...(
      [
        ["list_services", "guide.can.services"],
        ["verify_recipient", "guide.can.verify"],
        ["quote", "guide.can.quote"],
        ["pay_bill, order_status, cancel_bill", "guide.can.pay"],
        ["card_purchase", "guide.can.card"],
        ["my_allowance, my_bills, my_payments", "guide.can.read"],
        ["allowance_stop (from the card)", "guide.can.stop"],
      ] as const
    ).map(([tools, key]) => `- ${tools}: ${t(key)}`),
    "",
    `## ${t("guide.chain.title")}`,
    "",
    `- ${t("guide.chain.1")}`,
    `- ${t("guide.chain.2")}`,
    `- ${t("guide.chain.3")}`,
    `- ${t("guide.chain.docs")}: ${AEVUM_EXPLORER_URL}/address/${UCHI_CONTRACTS.allowances.address}`,
    "",
    `## ${t("guide.stop.title")}`,
    "",
    t("guide.stop.body"),
    "",
    "## Links",
    "",
    `- Site: ${SITE_ORIGIN}`,
    `- App: ${APP_ORIGIN}`,
    `- ${t("guide.test")}`,
    "",
  ]
  return new Response(lines.join("\n"), {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=300",
      "access-control-allow-origin": "*",
    },
  })
}
