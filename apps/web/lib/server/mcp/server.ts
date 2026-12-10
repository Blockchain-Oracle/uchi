import "server-only"
import { McpServer } from "@modelcontextprotocol/server"
import { BillAsk } from "@uchi/api"
import {
  AGENT_PURCHASE_MAX_CENTS,
  AGENT_REASON_MAX,
  AGENT_SHOP_MAX,
  BILL_KINDS,
  type BillKind,
  currencyOf,
  INVOICE_LIMITS,
  MCP_ORIGIN,
} from "@uchi/config"
import { maskName } from "@uchi/core"
import { catalogueService, catalogueVariation } from "@uchi/db"
import { t, tMaybe } from "@uchi/i18n"
import {
  type AgentCtx,
  env,
  mcpAllowance,
  mcpBillStatus,
  mcpBills,
  mcpCancelBill,
  mcpCardPurchase,
  mcpDraftInvoice,
  mcpMyInvoices,
  mcpPayBill,
  mcpPayments,
  mcpPurchaseStatus,
  mcpQuote,
  mcpStop,
  nameCheckAnswer,
  savedBillAsk,
  shownMinKobo,
} from "@uchi/services"
import { and, asc, eq, inArray } from "drizzle-orm"
import { z } from "zod"
import { db } from "../db"
import { allowanceText, billText, conditionText, fixUrl, purchaseText } from "./answers"
import { CARD_HTML, CARD_URI } from "./card-html.generated"

/**
 * Uchi as an MCP server (acceptance/S05.md D-S05-10…13): anyone can list billers, check a number and make a pay link;
 * a connected AI app pays saved bills inside its allowance with `pay_bill`, and buys with its own card with
 * `card_purchase`. Every spend is the chain's to allow or refuse. The model never sees a full number, a token, a card
 * number or a key; names and shops come back cut short, as data.
 */

const INSTRUCTIONS = [
  "Uchi pays bills back home in Nigeria (electricity, airtime, data, TV, exam PINs) and buys online with a card, from one account of digital dollars on the Aevum test network.",
  "An AI app pays only inside an allowance the person set with Face ID: the saved bills it may pay, how much each period, until when, and optionally a card of its own and the kinds of shop it may use. The allowance is enforced on chain: a payment outside it is refused on Aevum, with the numbers.",
  "Paying a saved bill: my_bills → quote { savedBillId, amount } (the card says whether the allowance covers it) → pay_bill { quoteId, reason } → order_status until Delivered. The money is held on Aevum until the biller delivers, and comes back by itself if not.",
  "A bill that isn't saved, or without an allowance: quote { kind, serviceId, number, … } returns a pay link a person opens and pays. Check meters and smartcards first with verify_recipient.",
  "Buying with the AI app's own card: card_purchase { shop, amountUsd, kind, reason }. On the test network the purchase goes through the card issuer's simulator. You never see the card number.",
  "Hosts that draw MCP Apps show quote, pay_bill, order_status, card_purchase and my_allowance as Uchi's card, which follows the payment and has Stop. When it shows, point the person to it instead of repeating it.",
  "A refusal answers { ok: false, condition, copy, fix_url }: say the copy and offer the fix link. Never retry a refused payment in a loop.",
  "Getting paid: draft_invoice { client, clientEmail?, lines: [{ description, quantity, priceUsd }], due?, note? } writes a Draft in the person's Uchi; it is not sent, numbered or signed. Its card's Review and send opens Uchi, where the person checks it and signs it with Face ID; only then does the client get it. my_invoices lists what's owed, overdue and paid.",
  "Removing Uchi from the AI app doesn't stop its allowance: the person presses Stop on the card or at app.uchipay.xyz/autopay. Amounts are in naira for bills and dollars for the card. Test network: nothing real is bought.",
].join("\n\n")

const CARD_META = {
  ui: { resourceUri: CARD_URI },
  "ui/resourceUri": CARD_URI,
  "openai/outputTemplate": CARD_URI,
}
const APP_ONLY = { ui: { resourceUri: CARD_URI, visibility: ["app"] } }
const MCP_APP_MIME = "text/html;profile=mcp-app"

/** Tools that need a connection: without a token the route answers 401, which starts the sign-in. */
const PERSONAL = new Set([
  "pay_bill",
  "card_purchase",
  "my_allowance",
  "my_bills",
  "my_payments",
  "allowance_view",
  "allowance_stop",
  "purchase_status",
  "draft_invoice",
  "my_invoices",
])

export function needsSignIn(tool: string, args: unknown): boolean {
  if (PERSONAL.has(tool)) return true
  const a = args as { savedBillId?: unknown; linkKey?: unknown } | null
  if (tool === "quote") return typeof a?.savedBillId === "string"
  return tool === "cancel_bill" && typeof a?.linkKey !== "string"
}

/** Status checks have their own bucket: an open card asks every few seconds. */
export const STATUS_TOOLS = new Set(["order_status", "purchase_status", "allowance_view"])

type Answer = {
  content: { type: "text"; text: string }[]
  structuredContent?: Record<string, unknown>
  _meta?: Record<string, unknown>
  isError?: boolean
}

const text = (s: string, data?: Record<string, unknown>): Answer => ({
  content: [{ type: "text", text: s }],
  ...(data ? { structuredContent: data } : {}),
})

const fail = (s: string): Answer => ({ content: [{ type: "text", text: s }], isError: true })

function serverInfo() {
  const origin = env.appOrigin()
  return {
    name: "uchi",
    title: "Uchi",
    version: "1.0.0",
    websiteUrl: MCP_ORIGIN,
    icons: [{ src: `${origin}/icon.svg`, mimeType: "image/svg+xml", sizes: ["any"] }],
  }
}

const KIND_NAMES = ["subscriptions", "groceries", "food", "travel", "other"] as const

export function createUchiServer(opts: { ctx: AgentCtx | null; caller: string }): McpServer {
  const { ctx } = opts
  const appName = ctx?.grant.appName ?? "your AI app"
  const grantId = ctx?.grant.id ?? null
  const scopes = new Set(ctx?.grant.scopes ?? [])
  const server = new McpServer(serverInfo(), { instructions: INSTRUCTIONS })

  /** A refusal or a problem: the product's words, the condition and where to fix it (Codex #13). */
  const refused = (c: { id: string; values: Record<string, string> }): Answer => {
    const copy = conditionText(c.id, { app: appName, ...c.values })
    const fix = fixUrl(c.id, grantId)
    return text(`${copy}${fix ? `\nFix: ${fix}` : ""}`, {
      ok: false,
      condition: c.id,
      values: c.values,
      copy,
      fix_url: fix,
    })
  }
  const needs = (scope: "read" | "pay" | "stop"): Answer | null => {
    if (!ctx) return refused({ id: "connect-expired", values: {} })
    if (!scopes.has(scope)) return refused({ id: "no-allowance", values: { app: appName } })
    return null
  }

  server.registerResource(
    "uchi-card",
    CARD_URI,
    {
      title: "Uchi card",
      description: "A bill, a card purchase or an allowance, followed live, with Stop",
      mimeType: MCP_APP_MIME,
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: MCP_APP_MIME,
          // the card loads billers' logos from the app; everything else it reads goes through tools
          text: CARD_HTML.replace("__UCHI_ORIGIN__", env.appOrigin()),
          _meta: {
            ui: {
              prefersBorder: false,
              csp: { connectDomains: [], resourceDomains: [env.appOrigin()] },
              permissions: { clipboardWrite: {} },
            },
          },
        },
      ],
    }),
  )

  server.registerTool(
    "list_services",
    {
      title: "List billers",
      description:
        "What Uchi can pay, by kind: Nigerian bills (electricity, airtime, data, tv, exam), priced in naira, and airtime abroad (airtime-abroad: Ghana, Cameroon, Rwanda, Eswatini, Kenya, Uganda, Tanzania, South Africa, Zambia, Malawi), priced in whole units of that country's currency (each biller's `currency`). With serviceId, that biller's plans (data bundles, TV bouquets, exam PIN types) and their codes.",
      inputSchema: z.object({
        kind: z.enum(BILL_KINDS).optional(),
        serviceId: z.string().max(40).optional(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ kind, serviceId }) => {
      const where = serviceId
        ? eq(catalogueService.serviceId, serviceId)
        : kind
          ? eq(catalogueService.kind, kind)
          : undefined
      const services = await db()
        .select()
        .from(catalogueService)
        .where(where ? and(where, eq(catalogueService.on, true)) : eq(catalogueService.on, true))
      const list = services.map((s) => {
        const min = shownMinKobo(s.serviceId, s.minKobo)
        return {
          serviceId: s.serviceId,
          name: s.name,
          kind: s.kind,
          up: s.up,
          currency: currencyOf(s.serviceId),
          minimum: min === null ? null : Number(min) / 100,
          maximum: s.maxKobo === null ? null : Number(s.maxKobo) / 100,
        }
      })
      if (!serviceId) return text(JSON.stringify({ services: list }, null, 2), { services: list })
      const plans = await db()
        .select()
        .from(catalogueVariation)
        .where(inArray(catalogueVariation.serviceId, [serviceId]))
        .orderBy(asc(catalogueVariation.kobo))
        .limit(60)
      const data = {
        service: list[0] ?? null,
        plans: plans.map((p) => ({
          plan: p.code,
          name: p.name.slice(0, 80),
          amount: Number(p.kobo) / 100,
        })),
      }
      return text(JSON.stringify(data, null, 2), data)
    },
  )

  server.registerTool(
    "verify_recipient",
    {
      title: "Check who a bill is for",
      description:
        "Ask the biller who a meter or TV smartcard belongs to before paying: the holder's name (first name and initials), the minimum, what's owed, a TV card's renewal price.",
      inputSchema: z.object({
        serviceId: z.string().max(40),
        number: z.string().regex(/^\d{10,13}$/),
        meterType: z.enum(["prepaid", "postpaid"]).optional(),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ serviceId, number, meterType }) => {
      const r = await nameCheckAnswer(db(), { serviceId, number, variant: meterType })
      if (r.kind === "condition") return refused(r)
      if (r.kind !== "found")
        return text("This biller has no name check: make sure the number is right.", {
          found: null,
        })
      const data = {
        found: true,
        holder: maskName(r.name),
        minimumNaira: r.minimumKobo ? Number(r.minimumKobo) / 100 : null,
        owedNaira: r.owesKobo ? Number(r.owesKobo) / 100 : null,
        bouquet: r.bouquet?.slice(0, 60) ?? null,
        renewalNaira: r.renewalKobo ? Number(r.renewalKobo) / 100 : null,
        dueDate: r.dueDate,
      }
      return text(JSON.stringify(data, null, 2), data)
    },
  )

  server.registerTool(
    "quote",
    {
      title: "Price a bill",
      description:
        "Price a bill. With a connection that has an allowance and a savedBillId (from my_bills): a quote this app may pay with pay_bill for 10 minutes, saying whether the allowance covers it. Otherwise: a pay link a person opens and pays. `amount` is in the biller's currency (naira for Nigerian bills; whole units of the country's currency for airtime abroad, as list_services says); plan codes from list_services.",
      inputSchema: z.object({
        savedBillId: z
          .string()
          .uuid()
          .optional()
          .describe("A saved bill from my_bills (needs a connection)"),
        kind: z.enum(BILL_KINDS).optional(),
        serviceId: z.string().max(40).optional(),
        number: z
          .string()
          .regex(/^\d{10,13}$/)
          .optional()
          .describe(
            "Meter, smartcard, phone or JAMB profile; airtime abroad: the number with its country code, digits only",
          ),
        amount: z
          .number()
          .positive()
          .max(1_000_000)
          .optional()
          .describe("In the biller's currency (list_services' `currency`)"),
        amountNaira: z
          .number()
          .positive()
          .max(1_000_000)
          .optional()
          .describe("The same as amount, kept for Nigerian bills"),
        plan: z.string().max(60).optional().describe("A plan code from list_services"),
        meterType: z.enum(["prepaid", "postpaid"]).optional(),
        tv: z
          .enum(["renew", "change"])
          .optional()
          .describe("TV: renew the current bouquet, or change to `plan`"),
        quantity: z.number().int().min(1).max(10).optional(),
        phone: z
          .string()
          .regex(/^\d{11}$/)
          .optional()
          .describe("Where the biller texts a token or PINs"),
        note: z.string().max(80).optional().describe("Pay link only: a short note for the payer"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
      _meta: CARD_META,
    },
    async (input) => {
      let base: { kind: BillKind; serviceId: string; number: string; variant?: string | undefined }
      if (input.savedBillId) {
        if (!ctx) return refused({ id: "connect-expired", values: {} })
        const b = await savedBillAsk(db(), ctx, input.savedBillId)
        if (!b) return fail("Unknown savedBillId: call my_bills for the saved bills.")
        base = {
          kind: b.kind as BillKind,
          serviceId: b.serviceId,
          number: b.number,
          variant: b.variant ?? undefined,
        }
      } else {
        if (!input.kind || !input.serviceId || !input.number)
          return fail("Give savedBillId, or kind, serviceId and number.")
        base = { kind: input.kind, serviceId: input.serviceId, number: input.number }
      }
      const variant =
        base.kind === "electricity"
          ? (input.meterType ?? base.variant ?? "prepaid")
          : base.kind === "tv"
            ? (input.tv ?? (input.plan ? "change" : "renew"))
            : base.variant
      const amount = input.amount ?? input.amountNaira
      const parsed = BillAsk.safeParse({
        ...base,
        variant,
        plan: input.plan,
        kobo: amount ? String(Math.round(amount * 100)) : undefined,
        quantity: input.quantity,
        phone: input.phone ?? ctx?.viewer.contactPhone ?? undefined,
      })
      if (!parsed.success)
        return fail(`That bill is missing something: ${parsed.error.issues[0]?.message ?? ""}`)
      const r = await mcpQuote(db(), ctx, parsed.data, { askedBy: appName, note: input.note })
      if (r.kind === "condition") return refused(r)
      return {
        ...text(billText(r.card, appName), r.card),
        ...(r.linkKey ? { _meta: { "uchi/linkKey": r.linkKey } } : {}),
      }
    },
  )

  server.registerTool(
    "pay_bill",
    {
      title: "Pay a quoted bill",
      description:
        "Pay a quote from `quote` inside this app's allowance. The chain checks the allowance and refuses anything outside it, with the numbers. Give a short reason the person will read. Safe to call again with the same quoteId: it never pays twice.",
      inputSchema: z.object({
        quoteId: z.string().regex(/^q_[a-z0-9]{8,32}$/),
        reason: z
          .string()
          .min(2)
          .max(AGENT_REASON_MAX)
          .describe("Why, in a few words: “Mum asked for light”"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      _meta: CARD_META,
    },
    async ({ quoteId, reason }) => {
      const no = needs("pay")
      if (no || !ctx) return no ?? fail("")
      const r = await mcpPayBill(db(), ctx, quoteId, reason)
      if (r.kind === "condition") return refused(r)
      return { ...text(billText(r.card, appName), r.card), ...(r.meta ? { _meta: r.meta } : {}) }
    },
  )

  server.registerTool(
    "order_status",
    {
      title: "Where a payment stands",
      description:
        "Follow a payment (p_…), a quote (q_…) or a pay link (its id): held, delivered with its token on the card, refunded, or refused on chain.",
      inputSchema: z.object({ id: z.string().min(4).max(40) }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: CARD_META,
    },
    async ({ id }) => {
      const r = await mcpBillStatus(db(), ctx, id)
      if (!r) return fail("Nothing found with that id.")
      if (r.kind === "condition") return refused(r)
      return { ...text(billText(r.card, appName), r.card), ...(r.meta ? { _meta: r.meta } : {}) }
    },
  )

  server.registerTool(
    "cancel_bill",
    {
      title: "Call off a pay link",
      description: "Cancel a pay link nobody has paid (its id from quote).",
      inputSchema: z.object({
        linkId: z.string().min(10).max(40),
        linkKey: z
          .string()
          .max(200)
          .optional()
          .describe("Given to the card when the link was made signed out"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: CARD_META,
    },
    async ({ linkId, linkKey }) => {
      const r = await mcpCancelBill(db(), ctx, linkId, linkKey ?? null)
      if (!r) return fail("That pay link isn't yours to cancel, or it's gone.")
      if (r.kind === "condition") return refused(r)
      return text(billText(r.card, appName), r.card)
    },
  )

  server.registerTool(
    "card_purchase",
    {
      title: "Buy with the app's own card",
      description: `Buy at a shop with this app's own card, inside its allowance (at most $${AGENT_PURCHASE_MAX_CENTS / 100} on the test network). kind is the kind of shop: subscriptions, groceries, food, travel or other. The chain holds the money before the issuer hears yes; a kind of shop that's off is declined on chain. You never see the card number.`,
      inputSchema: z.object({
        shop: z.string().min(2).max(AGENT_SHOP_MAX),
        amountUsd: z
          .number()
          .positive()
          .max(AGENT_PURCHASE_MAX_CENTS / 100),
        kind: z.enum(KIND_NAMES),
        reason: z.string().min(2).max(AGENT_REASON_MAX),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
      _meta: CARD_META,
    },
    async ({ shop, amountUsd, kind, reason }) => {
      const no = needs("pay")
      if (no || !ctx) return no ?? fail("")
      const r = await mcpCardPurchase(db(), ctx, {
        shop,
        cents: Math.round(amountUsd * 100),
        kind: KIND_NAMES.indexOf(kind),
        reason,
      })
      if (r.kind === "condition") return refused(r)
      return text(purchaseText(r.card), r.card)
    },
  )

  const allowanceAnswer = async () => {
    const no = needs("read")
    if (no || !ctx) return no ?? fail("")
    const a = await mcpAllowance(db(), ctx)
    return text(
      allowanceText(a, (k) => tMaybe(`card.kind.${k}`) ?? String(k)),
      a,
    )
  }

  server.registerTool(
    "my_allowance",
    {
      title: "This app's allowance",
      description:
        "What this app may pay: the saved bills, the limit, what's left this period, when it ends, its card and kinds of shop, recent payments and refusals with their links on Aevum.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: CARD_META,
    },
    allowanceAnswer,
  )

  server.registerTool(
    "my_bills",
    {
      title: "Saved bills",
      description:
        "The person's saved bills (label, kind, biller, last four digits, holder's first name) and whether this app's allowance covers each. Quote one with quote { savedBillId }.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const no = needs("read")
      if (no || !ctx) return no ?? fail("")
      const bills = await mcpBills(db(), ctx)
      return text(bills.length ? JSON.stringify({ bills }, null, 2) : t("mcp.bills.none"), {
        bills,
      })
    },
  )

  server.registerTool(
    "my_payments",
    {
      title: "Recent payments",
      description: "The person's last ten bill payments, who paid them and where each stands.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const no = needs("read")
      if (no || !ctx) return no ?? fail("")
      const payments = await mcpPayments(db(), ctx)
      return text(
        payments.length ? JSON.stringify({ payments }, null, 2) : t("mcp.payments.none"),
        {
          payments,
        },
      )
    },
  )

  // the card's own calls: hidden from the model (MCP Apps `visibility: ["app"]`)
  server.registerTool(
    "allowance_view",
    {
      title: "Allowance (card)",
      description: "The allowance card's refresh.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: APP_ONLY,
    },
    allowanceAnswer,
  )

  server.registerTool(
    "draft_invoice",
    {
      title: "Draft an invoice",
      description:
        'Draft an invoice to the person\'s client, in dollars (test network). It is saved as a Draft in their Uchi, "Drafted by" this app: it is not numbered, not signed and not sent. Only the person sends it, with Face ID, from the card\'s Review and send. Amounts are dollars with cents ("300" or "12.50").',
      inputSchema: z.object({
        client: z
          .string()
          .trim()
          .min(1)
          .max(INVOICE_LIMITS.nameMax)
          .describe("Who it's to (a person or a company)"),
        clientEmail: z
          .string()
          .trim()
          .email()
          .max(254)
          .optional()
          .describe("Their email: Uchi emails them the invoice once it's sent"),
        lines: z
          .array(
            z.object({
              description: z.string().trim().min(1).max(INVOICE_LIMITS.descriptionMax),
              quantity: z.number().int().min(1).max(INVOICE_LIMITS.maxQuantity).default(1),
              priceUsd: z
                .string()
                .regex(/^\$?\d{1,5}(\.\d{1,2})?$/)
                .describe("Price of one, in dollars"),
            }),
          )
          .min(1)
          .max(INVOICE_LIMITS.maxLines),
        due: z
          .enum(["receipt", "7", "14", "30"])
          .optional()
          .describe("When it's due: on receipt or days after sending (default 14)"),
        note: z.string().trim().max(INVOICE_LIMITS.noteMax).optional(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: CARD_META,
    },
    async (input) => {
      const no = needs("read")
      if (no || !ctx) return no ?? fail("")
      const d = await mcpDraftInvoice(db(), ctx.viewer, appName, input)
      if (!d) return fail(t("mcpCard.invoice.failed"))
      return text(
        t("mcpCard.invoice.drafted", { client: d.client, usd: d.totalUsd, url: d.reviewUrl }),
        { view: "invoice", ...d },
      )
    },
  )

  server.registerTool(
    "my_invoices",
    {
      title: "Invoices",
      description:
        "The person's invoices: what clients owe, what's overdue and paid this month, and each invoice's number, client, state, total and who paid it (an address on Aevum). Never a client's email.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const no = needs("read")
      if (no || !ctx) return no ?? fail("")
      const v = await mcpMyInvoices(db(), ctx.viewer)
      return text(JSON.stringify(v, null, 2), v)
    },
  )

  server.registerTool(
    "allowance_stop",
    {
      title: "Stop the allowance (card)",
      description:
        "Stop on the card: this app's key ends its own allowance on Aevum, and its card closes.",
      inputSchema: z.object({}),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: APP_ONLY,
    },
    async () => {
      const no = needs("stop")
      if (no || !ctx) return no ?? fail("")
      const a = await mcpStop(db(), ctx)
      return text(
        allowanceText(a, (k) => tMaybe(`card.kind.${k}`) ?? String(k)),
        a,
      )
    },
  )

  server.registerTool(
    "purchase_status",
    {
      title: "Purchase (card)",
      description: "The purchase card's refresh.",
      inputSchema: z.object({ purchaseId: z.string().min(4).max(64) }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: APP_ONLY,
    },
    async ({ purchaseId }) => {
      const no = needs("read")
      if (no || !ctx) return no ?? fail("")
      const r = await mcpPurchaseStatus(db(), ctx, purchaseId)
      if (!r) return fail("Nothing found with that id.")
      if (r.kind === "condition") return refused(r)
      return text(purchaseText(r.card), r.card)
    },
  )

  return server
}
