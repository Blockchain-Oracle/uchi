import {
  AEVUM_EXPLORER_URL,
  AGENT_PROOF,
  APP_ORIGIN,
  MCP_ENDPOINT,
  MCP_ORIGIN,
  UCHI_CONTRACTS,
} from "@uchi/config"
import { type MessageKey, t } from "@uchi/i18n"
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CreditCard,
  Eye,
  FileSearch,
  ListChecks,
  OctagonX,
  Receipt,
  Zap,
} from "lucide-react"
import type { Metadata } from "next"
import { CardFace } from "@/components/app/card-teaser"
import { LogoDisc } from "@/components/coin"
import { Nav, type Role, SiteFooter } from "@/components/site/chrome"
import { CopyButton } from "@/components/ui/copy"
import { LiveDot } from "@/components/ui/panel"
import { BILLER_LOGO } from "@/lib/biller-logos"

export function generateMetadata(): Metadata {
  return {
    title: t("guide.meta"),
    description: t("holding.mcp.body"),
  }
}

const HERE: Role = "mcp"
const enc = encodeURIComponent
const b64 = (s: string) => Buffer.from(s).toString("base64")
const MARKETPLACE = `${MCP_ORIGIN}/marketplace.json`

/** Each AI app: how Uchi goes in, in one click or one command, and whether it draws Uchi's card or answers in text. Built per request: one name is words. */
const apps = (): {
  id: string
  name: string
  logo: string
  card: boolean
  how: MessageKey
  add?: string
  command?: string
}[] => [
  {
    id: "claude",
    name: "Claude",
    logo: "/logos/claude.svg",
    card: true,
    how: "guide.app.claude",
    add: `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Uchi&connectorUrl=${enc(MCP_ENDPOINT)}`,
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    logo: "/logos/chatgpt.svg",
    card: true,
    how: "guide.app.chatgpt",
  },
  {
    id: "vscode",
    name: "VS Code",
    logo: "/logos/ai/vscode.svg",
    card: true,
    how: "guide.app.vscode",
    add: `https://vscode.dev/redirect/mcp/install?name=uchi&config=${enc(JSON.stringify({ type: "http", url: MCP_ENDPOINT }))}`,
  },
  {
    id: "cursor",
    name: "Cursor",
    logo: "/logos/ai/cursor.svg",
    card: true,
    how: "guide.app.cursor",
    add: `cursor://anysphere.cursor-deeplink/mcp/install?name=uchi&config=${enc(b64(JSON.stringify({ url: MCP_ENDPOINT })))}`,
  },
  {
    id: "claude-code",
    name: "Claude Code",
    logo: "/logos/ai/claude-code.svg",
    card: false,
    how: "guide.app.claudeCode",
    command: `claude mcp add --transport http --scope user uchi ${MCP_ENDPOINT}`,
  },
  {
    id: "codex",
    name: "Codex",
    logo: "/logos/ai/codex.svg",
    card: false,
    how: "guide.app.codex",
    command: `codex mcp add uchi --url ${MCP_ENDPOINT}`,
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    logo: "/logos/ai/gemini-cli.svg",
    card: false,
    how: "guide.app.gemini",
    command: `gemini mcp add --transport http uchi ${MCP_ENDPOINT}`,
  },
  {
    id: "other",
    name: t("guide.app.other"),
    logo: "/icon.svg",
    card: false,
    how: "guide.app.other.how",
  },
]

const CAN: { icon: typeof Zap; key: MessageKey }[] = [
  { icon: ListChecks, key: "guide.can.services" },
  { icon: FileSearch, key: "guide.can.verify" },
  { icon: Receipt, key: "guide.can.quote" },
  { icon: Zap, key: "guide.can.pay" },
  { icon: CreditCard, key: "guide.can.card" },
  { icon: Eye, key: "guide.can.read" },
  { icon: OctagonX, key: "guide.can.stop" },
]

/**
 * The guide on `mcp.<domain>` (surfaces/mcp.md § The guide): Uchi's address for AI apps with Copy, Add to Claude, one
 * click or one command for each other app, what it can do, why the limit holds (it's on chain), and how to stop it.
 */
export default function GuidePage() {
  const APPS = apps()
  const claude = APPS[0]?.add ?? MCP_ORIGIN
  return (
    <>
      <div className="relative p-2.5">
        <div className="relative overflow-hidden rounded-frame bg-ink pb-12 text-on-ink md:pb-20">
          <span aria-hidden className="dot-grid absolute inset-0" />
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[70%] bg-[radial-gradient(ellipse_60%_70%_at_50%_100%,color-mix(in_oklab,var(--color-live)_30%,transparent),transparent_70%)]"
          />
          <Nav role={HERE} app={APP_ORIGIN} />
          <main className="relative z-10 mx-auto flex max-w-[860px] flex-col items-center px-5 pt-8 text-center sm:pt-14">
            <p className="inline-flex h-8 items-center gap-2 rounded-full border border-on-ink/15 bg-on-ink/5 px-3.5 text-[13px] font-medium text-on-ink/80">
              <LiveDot />
              {t("nav.network")}
            </p>
            <h1 className="mt-6 font-display text-display-xl text-balance">
              {t("holding.mcp.titleStart")}{" "}
              <span className="text-on-ink/45">{t("holding.mcp.titleEnd")}</span>
            </h1>
            <p className="mx-auto mt-5 max-w-[600px] text-[17px] leading-7 text-pretty text-on-ink/65">
              {t("holding.mcp.body")}
            </p>
            <div className="mt-8 flex w-full max-w-[560px] flex-col gap-2 rounded-2xl bg-on-ink/8 p-2 text-left ring-1 ring-on-ink/15 sm:flex-row sm:items-center">
              <span className="sr-only">{t("guide.address")}</span>
              <code className="min-w-0 flex-1 truncate px-3 py-2 font-mono text-[15px] text-on-ink">
                {MCP_ENDPOINT}
              </code>
              <CopyButton
                text={MCP_ENDPOINT}
                className="justify-center border-0 bg-on-ink text-ink hover:bg-on-ink/90"
              />
            </div>
            <div className="mt-5 flex flex-wrap justify-center gap-2 sm:gap-3">
              <a
                href={claude}
                target="_blank"
                rel="noopener"
                className="inline-flex h-12 items-center gap-2 rounded-full bg-on-ink px-6 text-base font-semibold text-ink transition-transform active:translate-y-px"
              >
                <img src="/logos/claude.svg" alt="" className="size-5" />
                {t("guide.addClaude")}
                <span className="sr-only">{t("nav.newTab")}</span>
              </a>
              <a
                href="#add"
                className="inline-flex h-12 items-center gap-2 rounded-full px-5 text-base font-semibold text-on-ink ring-1 ring-on-ink/25 transition-colors hover:bg-on-ink/10"
              >
                {t("guide.how")}
                <ArrowRight className="size-4" aria-hidden />
              </a>
            </div>
            <InTheChat />
          </main>
        </div>
      </div>

      <section id="add" className="mx-auto max-w-[1160px] scroll-mt-6 px-5 py-14 sm:px-8 md:py-20">
        <h2 className="font-display text-section-title">{t("guide.add.title")}</h2>
        <p className="mt-2 max-w-2xl text-body-md text-mute text-pretty">{t("guide.add.line")}</p>
        <ul className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {APPS.map((a) => (
            <li
              key={a.id}
              className="flex min-w-0 flex-col gap-4 rounded-xl border border-rule bg-card p-5"
            >
              <div className="flex items-center gap-3">
                <img
                  src={a.logo}
                  alt=""
                  className="size-11 rounded-xl border border-rule bg-paper p-2"
                />
                <div className="min-w-0">
                  <h3 className="text-[17px] font-semibold">{a.name}</h3>
                  {a.id === "other" ? null : (
                    <p className="text-[13px] font-medium text-mute">
                      {a.card ? t("guide.add.card") : t("guide.add.text")}
                    </p>
                  )}
                </div>
              </div>
              <p className="text-body-sm text-pretty [overflow-wrap:anywhere]">
                {t(a.how, { marketplace: MARKETPLACE })}
              </p>
              <div className="mt-auto">
                {a.add ? (
                  <a
                    href={a.add}
                    target={a.add.startsWith("https:") ? "_blank" : undefined}
                    rel="noopener"
                    className="inline-flex h-10 items-center gap-1.5 rounded-full bg-ink px-4 text-[14px] font-semibold text-on-ink transition-transform active:translate-y-px"
                  >
                    {a.id === "claude" ? t("guide.addClaude") : t("guide.add.oneClick")}
                    <ArrowUpRight className="size-4" aria-hidden />
                  </a>
                ) : a.command ? (
                  <div className="flex items-center gap-2 rounded-lg bg-paper p-1.5 pl-3">
                    <code className="min-w-0 flex-1 overflow-x-auto font-mono text-[12.5px] whitespace-nowrap">
                      {a.command}
                    </code>
                    <CopyButton text={a.command} compact label={t("guide.add.copy")} />
                  </div>
                ) : (
                  <div className="flex items-center gap-2 rounded-lg bg-paper p-1.5 pl-3">
                    <code className="min-w-0 flex-1 truncate font-mono text-[12.5px]">
                      {MCP_ENDPOINT}
                    </code>
                    <CopyButton text={MCP_ENDPOINT} compact />
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
        <p className="mt-5 max-w-2xl text-body-sm text-mute text-pretty">{t("guide.token")}</p>
      </section>

      <section className="mx-auto grid max-w-[1160px] gap-4 px-5 pb-14 sm:px-8 md:pb-20 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="rounded-xl border border-rule bg-card p-6 sm:p-8">
          <h2 className="font-display text-section-title">{t("guide.can.title")}</h2>
          <p className="mt-2 text-body-md text-mute text-pretty">{t("guide.can.line")}</p>
          <ul className="mt-6 flex flex-col">
            {CAN.map(({ icon: Icon, key }) => (
              <li
                key={key}
                className="flex items-start gap-3 border-b border-rule py-3.5 last:border-b-0"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-wash">
                  <Icon className="size-4" aria-hidden />
                </span>
                <span className="pt-1.5 text-body-md text-pretty">{t(key)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col gap-4">
          <div className="rounded-xl bg-ink p-6 text-on-ink sm:p-8">
            <h2 className="font-display text-section-title">{t("guide.chain.title")}</h2>
            <ol className="mt-5 flex flex-col gap-4">
              {(["guide.chain.1", "guide.chain.2", "guide.chain.3"] as const).map((k, i) => (
                <li key={k} className="flex gap-3">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-on-ink/10 font-mono text-[13px]">
                    {i + 1}
                  </span>
                  <span className="text-body-md text-pretty text-on-ink/80">{t(k)}</span>
                </li>
              ))}
            </ol>
            <a
              href={`${AEVUM_EXPLORER_URL}/address/${UCHI_CONTRACTS.allowances.address}`}
              target="_blank"
              rel="noopener"
              className="mt-6 inline-flex items-center gap-1 text-body-sm font-semibold text-on-ink underline-offset-4 hover:underline"
            >
              {t("guide.chain.docs")}
              <ArrowUpRight className="size-4" aria-hidden />
              <span className="sr-only">{t("nav.newTab")}</span>
            </a>
          </div>
          <div className="rounded-xl border border-rule bg-card p-6 sm:p-8">
            <h2 className="font-display text-section-title">{t("guide.stop.title")}</h2>
            <p className="mt-2 text-body-md text-pretty">{t("guide.stop.body")}</p>
            <a
              href={`${APP_ORIGIN}/autopay`}
              className="mt-5 inline-flex h-11 items-center gap-2 rounded-full bg-ink px-5 text-[15px] font-semibold text-on-ink transition-transform active:translate-y-px"
            >
              {t("guide.stop.cta")}
              <ArrowRight className="size-4" aria-hidden />
            </a>
          </div>
          <p className="px-1 text-body-sm text-mute">{t("guide.test")}</p>
        </div>
      </section>

      <SiteFooter />
    </>
  )
}

/**
 * The first screen's proof (the card is core): what Uchi shows in the chat, drawn from the 10 Dec walk on Aevum. The
 * ask, the bill at Delivered with its allowance strip and Stop, beside the AI app's own card and a refusal Aevum mined.
 */
function InTheChat() {
  return (
    <figure className="mt-12 w-full max-w-[880px] text-left sm:mt-14">
      <div className="grid items-center gap-6 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-10">
        <div className="flex flex-col gap-3">
          <p className="max-w-[80%] self-end rounded-2xl rounded-br-md bg-on-ink/12 px-4 py-2.5 text-[15px] text-on-ink">
            {t("guide.show.ask")}
          </p>
          <div className="overflow-hidden rounded-[24px] bg-card text-ink shadow-pop">
            <div className="flex flex-col gap-3.5 p-5">
              <div className="flex items-center gap-3">
                <LogoDisc
                  src={BILLER_LOGO["portharcourt-electric"]}
                  className="size-10 ring-1 ring-rule"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{t("biller.portharcourt-electric")}</p>
                  <p className="digits truncate text-[13px] text-mute">{t("guide.show.detail")}</p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-delivered-surface px-2.5 py-1 text-[12px] font-semibold text-delivered">
                  <Check className="size-3.5" aria-hidden />
                  {t("status.delivered")}
                </span>
              </div>
              <p className="font-display text-[34px] leading-none font-semibold tracking-[-0.03em]">
                ₦100{" "}
                <span className="text-[17px] font-medium tracking-normal text-mute">$0.07</span>
              </p>
              <div className="grid grid-cols-4 gap-1.5" aria-hidden>
                {[0, 1, 2, 3].map((i) => (
                  <span key={i} className="h-1 rounded-full bg-ink" />
                ))}
              </div>
              <div className="rounded-md border border-dashed border-input bg-paper px-3 py-2.5">
                <p className="label text-mute">{t("holding.receipt.tokenLabel")}</p>
                <p className="digits mt-1 text-[15px] whitespace-nowrap max-[359px]:text-[13px]">
                  {t("guide.show.token")}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 bg-ink px-5 py-3.5 text-on-ink">
              <div className="min-w-0">
                <p className="text-[14px] font-semibold">{t("guide.show.paid")}</p>
                <p className="text-[13px] text-on-ink/65">{t("guide.show.used")}</p>
              </div>
              <span className="inline-flex h-9 shrink-0 items-center rounded-full bg-on-ink px-4 text-[14px] font-semibold text-ink">
                {t("guide.show.stop")}
              </span>
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-4 max-lg:mx-auto max-lg:w-full max-lg:max-w-[340px]">
          <CardFace
            name={t("guide.show.cardName")}
            last4="4837"
            className="ring-1 ring-white/10 lg:rotate-[4deg]"
          />
          <div className="rounded-2xl bg-on-ink/8 p-4 ring-1 ring-on-ink/12">
            <p className="label text-on-ink/55">{t("guide.show.refusedLabel")}</p>
            <p className="mt-1.5 text-[14px] leading-snug text-on-ink/85 text-pretty">
              {t("guide.show.refused")}
            </p>
            <a
              href={`${AEVUM_EXPLORER_URL}/tx/${AGENT_PROOF.overLimit}`}
              target="_blank"
              rel="noopener"
              className="mt-2 inline-flex items-center gap-1 text-[14px] font-semibold text-on-ink underline-offset-4 hover:underline"
            >
              {t("guide.show.onAevum")}
              <ArrowUpRight className="size-3.5" aria-hidden />
              <span className="sr-only">{t("nav.newTab")}</span>
            </a>
          </div>
        </div>
      </div>
      <figcaption className="mt-5 text-center text-[13px] text-on-ink/50 text-pretty">
        {t("guide.show.caption")}
      </figcaption>
    </figure>
  )
}
