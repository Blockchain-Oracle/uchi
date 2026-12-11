import {
  AEVUM_EXPLORER_URL,
  APP_ORIGIN,
  BILL_KINDS,
  BILLERS,
  type BillerId,
  type BillKind,
  CARD_HOLD_TIMING,
  hostRole,
  NIGERIA_BILLERS,
  WALK_PROOF,
} from "@uchi/config"
import { type MessageKey, t } from "@uchi/i18n"
import { type CardTiming, cardTiming } from "@uchi/services"
import { ArrowRight, ArrowUpRight, Ban, Check, FileText, RotateCcw } from "lucide-react"
import { headers } from "next/headers"
import type { ReactNode } from "react"
import { CardFace } from "@/components/app/card-teaser"
import { LogoDisc, LogoStack } from "@/components/coin"
import { Globe } from "@/components/globe"
import { Nav, type Role, SiteFooter } from "@/components/site/chrome"
import { LiveDot } from "@/components/ui/panel"
import { cn } from "@/lib/app/cn"
import { BILLER_LOGO } from "@/lib/biller-logos"
import { CONTRACT_ROWS } from "@/lib/docs/chain-facts"
import { source } from "@/lib/docs/source"
import { db } from "@/lib/server/db"

/** Each address shows its own headline; `www` reads as the site. */
const LINES: Record<
  Role,
  { start: MessageKey; end: MessageKey; body: MessageKey; short: MessageKey }
> = {
  site: {
    start: "holding.site.titleStart",
    end: "holding.site.titleEnd",
    body: "holding.site.body",
    short: "holding.site.short",
  },
  app: {
    start: "holding.app.titleStart",
    end: "holding.app.titleEnd",
    body: "holding.app.body",
    short: "holding.site.short",
  },
  mcp: {
    start: "holding.mcp.titleStart",
    end: "holding.mcp.titleEnd",
    body: "holding.mcp.body",
    short: "holding.mcp.short",
  },
  docs: {
    start: "holding.docs.titleStart",
    end: "holding.docs.titleEnd",
    body: "holding.docs.body",
    short: "holding.docs.body",
  },
}

/** One entry per brand for the billers count: data plans repeat their network, so they're left out. */
const BAND_KINDS = [
  NIGERIA_BILLERS.airtime,
  NIGERIA_BILLERS.tv,
  NIGERIA_BILLERS.electricity,
  NIGERIA_BILLERS.exam,
] as const
const BRANDS: readonly BillerId[] = Array.from(
  { length: Math.max(...BAND_KINDS.map((list) => list.length)) },
  (_, i) => BAND_KINDS.flatMap((list) => (i < list.length ? [list[i] as BillerId] : [])),
).flat()

/** Four discs fit the narrowest tile whole; a longer list shows three and a "+n". */
const DISCS_PER_TILE = 4

/** Each kind's output wears its tint (DESIGN.md § Colors); written out so the classes are generated. */
const KIND_TINT: Record<BillKind, string> = {
  electricity: "bg-kind-electricity",
  airtime: "bg-kind-airtime",
  data: "bg-kind-data",
  tv: "bg-kind-tv",
  exam: "bg-kind-exam",
  "airtime-abroad": "bg-kind-airtime",
}

/** The docs' front page: each section with its key pages, in reading order. Names, icons and titles come from the docs. */
const DOCS_SECTIONS = [
  {
    slug: "guide",
    pages: [
      "quickstart",
      "how-it-works",
      "pay-a-bill",
      "name-check",
      "payment-states",
      "pay-links",
      "invoices",
      "add-money",
    ],
  },
  { slug: "card", pages: ["get-a-card", "a-purchase", "controls", "share"] },
  { slug: "ai", pages: ["connect", "tools", "stop"] },
  { slug: "aevum", pages: ["contracts", "held-money", "proof"] },
  { slug: "build", pages: ["bill-pipeline", "card-gateway", "run-it"] },
] as const

/** Four ways in, by what a visitor came to do; the AI one is the whole docs as one file. */
const DOCS_START = [
  { label: "holding.docs.start.use", page: ["guide", "quickstart"] },
  { label: "holding.docs.start.build", page: ["build", "run-it"] },
  { label: "holding.docs.start.chain", page: ["aevum", "proof"] },
] as const satisfies readonly { label: MessageKey; page: readonly string[] }[]

/** A docs page by its slugs; a missing one fails the build rather than linking nowhere. */
function docsPage(slugs: readonly string[]) {
  const page = source.getPage([...slugs])
  if (!page) throw new Error(`docs page missing: ${slugs.join("/")}`)
  return page
}

export default async function HoldingPage() {
  const hostname = (await headers()).get("host")
  const host = hostRole(hostname)
  const role: Role = host === "www" ? "site" : host
  const lines = LINES[role]
  // the app lives on its own host in production; on this origin elsewhere
  const app = hostname?.endsWith("uchipay.xyz") ? APP_ORIGIN : "/app"
  // the card's approval time, live; the measured one if the database is slow or has none
  const timing = await Promise.race([
    cardTiming(db()).catch(() => null),
    new Promise<null>((r) => setTimeout(() => r(null), 1_500)),
  ])

  return (
    <>
      <div className="relative p-2.5">
        <div className="relative overflow-hidden rounded-frame bg-ink pb-10 text-on-ink md:pb-28">
          <span aria-hidden className="dot-grid absolute inset-0" />
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[70%] bg-[radial-gradient(ellipse_60%_70%_at_50%_100%,color-mix(in_oklab,var(--color-live)_30%,transparent),transparent_70%)]"
          />

          <Nav role={role} app={app} />

          <main className="relative z-10">
            <div className="mx-auto flex max-w-[1000px] flex-col items-center px-5 pt-8 text-center sm:pt-14 lg:pt-14">
              <p className="rise inline-flex h-8 items-center gap-2 rounded-full border border-on-ink/15 bg-on-ink/5 px-3.5 text-[13px] font-medium text-on-ink/80">
                <LiveDot />
                {t("nav.network")}
              </p>
              {/* the headline and its line rise as one block (a rising paragraph alone didn't paint in Chrome) */}
              <div className="rise [animation-delay:80ms]">
                <h1 className="mt-6 font-display text-display-xl text-balance">
                  {t(lines.start)} <span className="text-on-ink/45">{t(lines.end)}</span>
                </h1>
                <p className="mx-auto mt-5 max-w-[600px] text-[17px] leading-7 text-pretty text-on-ink/65 max-sm:hidden">
                  {t(lines.body)}
                </p>
                {/* phones: one line, so the bill and the card reach the first screen */}
                <p className="mt-4 text-[16px] leading-6 text-pretty text-on-ink/65 sm:hidden">
                  {t(lines.short)}
                </p>
              </div>
              <div className="rise mt-6 flex flex-wrap justify-center gap-2 [animation-delay:240ms] sm:mt-8 sm:gap-3">
                {/* the docs' own host leads into the docs; every other host into a test meter */}
                <a
                  href={role === "docs" ? "/docs/guide" : `${app}/pay`}
                  className="inline-flex h-11 items-center gap-2 rounded-full bg-on-ink px-4 text-[15px] font-semibold text-ink transition-transform active:translate-y-px sm:h-12 sm:px-6 sm:text-base"
                >
                  {t(role === "docs" ? "holding.cta.docs" : "holding.cta.try")}
                  <ArrowRight className="size-4" aria-hidden />
                </a>
                <a
                  href={app}
                  className="inline-flex h-11 items-center rounded-full border border-on-ink/20 px-4 text-[15px] font-semibold text-on-ink transition-colors hover:bg-on-ink/10 sm:h-12 sm:px-6 sm:text-base"
                >
                  {t("holding.cta.app")}
                </a>
              </div>
            </div>

            <Showcase />
          </main>
        </div>

        <dl
          className={cn(
            "mx-auto mt-3 grid max-w-[680px] grid-cols-3 divide-x divide-rule rounded-xl border border-rule bg-card py-4 text-center",
            "md:absolute md:bottom-2.5 md:left-1/2 md:mt-0 md:w-[640px] md:-translate-x-1/2 md:rounded-none md:border-0 md:bg-paper md:px-8 md:pt-5 md:pb-4",
            // the notch's two slanted sides (DESIGN.md § Components, Landing notch)
            "md:[clip-path:polygon(22px_0,calc(100%-22px)_0,100%_100%,0_100%)]",
          )}
        >
          {role === "docs" ? (
            <>
              <Stat value={String(source.getPages().length)} label={t("holding.docs.stat.pages")} />
              <Stat value={String(DOCS_SECTIONS.length)} label={t("holding.docs.stat.sections")} />
              <Stat
                value={String(CONTRACT_ROWS.filter((row) => row.ours).length)}
                label={t("holding.docs.stat.contracts")}
              />
            </>
          ) : (
            <>
              <Stat value={String(BRANDS.length)} label={t("holding.stat.billers")} />
              <Stat value={t("holding.stat.fee")} label={t("holding.stat.feeLabel")} />
              <Stat value={t("holding.stat.passkey")} label={t("holding.stat.passkeyLabel")} />
            </>
          )}
        </dl>
      </div>

      {role === "docs" ? (
        <>
          <DocsSections />
          <DocsStart />
        </>
      ) : (
        <ProductSections app={app} timing={timing} />
      )}

      <SiteFooter />
    </>
  )
}

/** The site's two sections below the first screen: every kind of bill and the card, then each path proven on Aevum. */
function ProductSections({ app, timing }: { app: string; timing: CardTiming | null }) {
  return (
    <>
      <section className="px-4 pt-14 pb-16 sm:px-6 md:pt-20 md:pb-24">
        <div className="mx-auto max-w-[1180px]">
          <SectionHead title={t("holding.kinds.title")} line={t("holding.kinds.body")} />
          <ul className="mt-10 grid gap-3 sm:grid-cols-2 md:mt-14 lg:grid-cols-3 lg:gap-4">
            {BILL_KINDS.map((kind) => {
              const billers = BILLERS[kind]
              const logos = [...new Set(billers.map((id) => BILLER_LOGO[id]))]
              const shown = logos.length > DISCS_PER_TILE ? DISCS_PER_TILE - 1 : logos.length
              const more = logos.length - shown
              return (
                <li key={kind}>
                  <a
                    href={`${app}/pay/${kind}`}
                    className="group flex h-full min-h-[230px] flex-col rounded-xl border border-rule bg-card p-6 transition-[translate,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-ink/20 hover:shadow-lift"
                  >
                    <span className="flex items-start justify-between gap-3">
                      <LogoStack
                        logos={logos.slice(0, shown)}
                        more={more > 0 ? t("holding.more", { count: more }) : undefined}
                        size="size-11 shadow-[0_0_0_4px_var(--color-rule)]"
                        overlap="-ml-2.5"
                      />
                      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-wash transition-colors group-hover:bg-ink group-hover:text-on-ink">
                        <ArrowUpRight className="size-4" aria-hidden />
                      </span>
                    </span>
                    <span className="mt-auto pt-8">
                      <span className="block font-display text-[26px] leading-tight font-semibold tracking-[-0.04em]">
                        {t(`holding.kind.${kind}`)}
                      </span>
                      <span className="mt-1 block text-body-sm text-mute">
                        {t(`holding.kindCount.${kind}`, { count: billers.length })}
                      </span>
                      <span className="mt-4 flex flex-wrap items-center gap-2 text-[13px] font-medium">
                        <span className="sr-only">
                          {t("holding.kindFlow", {
                            input: t(`holding.kindIn.${kind}`),
                            output: t(`holding.kindOut.${kind}`),
                          })}
                        </span>
                        <span aria-hidden className="rounded-full border border-rule px-3 py-1">
                          {t(`holding.kindIn.${kind}`)}
                        </span>
                        <ArrowRight aria-hidden className="size-3.5 text-second" />
                        <span aria-hidden className={cn("rounded-full px-3 py-1", KIND_TINT[kind])}>
                          {t(`holding.kindOut.${kind}`)}
                        </span>
                      </span>
                    </span>
                  </a>
                </li>
              )
            })}
            <li>
              <a
                href={`${app}/card`}
                className="group relative flex h-full min-h-[230px] flex-col overflow-hidden rounded-xl bg-ink p-6 text-on-ink transition-transform duration-200 hover:-translate-y-0.5"
              >
                <span className="glow" />
                <span className="relative flex items-start justify-end gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-on-ink/10 transition-colors group-hover:bg-on-ink group-hover:text-ink">
                    <ArrowUpRight className="size-4" aria-hidden />
                  </span>
                </span>
                <span className="relative mt-auto pt-8">
                  <span className="block font-display text-[26px] leading-tight font-semibold tracking-[-0.04em]">
                    {t("holding.card.title")}
                  </span>
                  <span className="mt-1 block max-w-[62%] text-body-sm text-on-ink/65">
                    {t("holding.card.body")}
                  </span>
                </span>
                <span
                  aria-hidden
                  className="pointer-events-none absolute -right-16 bottom-6 w-[150px] rotate-[-12deg] transition-transform duration-500 group-hover:rotate-[-6deg] motion-reduce:transition-none sm:-right-14 sm:bottom-8 sm:w-[190px]"
                >
                  <CardFace className="ring-1 ring-white/10" />
                </span>
              </a>
            </li>
          </ul>
        </div>
      </section>

      <section className="px-4 pb-16 sm:px-6 md:pb-24">
        <div className="mx-auto max-w-[1180px]">
          <SectionHead title={t("holding.proof.title")} line={t("holding.proof.line")} />
          {/* three across from 1100 px; at 810 the invoice goes under the two; stacked on phones */}
          <div className="mt-10 grid gap-3 md:mt-12 md:max-[1099px]:grid-cols-2 lg:gap-4 min-[1100px]:grid-cols-[1.2fr_1fr_1fr]">
            <Proof
              title={t("holding.proof.bill")}
              steps={[
                { text: t("holding.proof.bill.held"), tx: WALK_PROOF.billHeld },
                { text: t("holding.proof.bill.delivered"), tx: WALK_PROOF.billDelivered },
                { text: t("holding.proof.bill.failed"), tx: WALK_PROOF.billFailedBack, back: true },
                { text: t("holding.proof.bill.late"), tx: WALK_PROOF.billLateBack, back: true },
              ]}
            />
            <Proof
              ink
              title={t("holding.proof.card")}
              steps={[
                { text: t("holding.proof.card.held"), tx: WALK_PROOF.cardHeld },
                { text: t("holding.proof.card.late"), tx: WALK_PROOF.cardLateBack, back: true },
              ]}
            >
              <HoldTiming live={timing} />
            </Proof>
            <Proof
              title={t("holding.proof.invoice")}
              chip={t("holding.proof.new")}
              className="md:max-[1099px]:col-span-2"
              steps={[
                { text: t("holding.proof.invoice.paid"), tx: WALK_PROOF.invoicePaid },
                {
                  text: t("holding.proof.invoice.again"),
                  tx: WALK_PROOF.invoicePaidAgain,
                  refused: true,
                },
                {
                  text: t("holding.proof.invoice.cancelled"),
                  tx: WALK_PROOF.invoicePayCancelled,
                  refused: true,
                },
              ]}
            />
          </div>
        </div>
      </section>
    </>
  )
}

/** The docs' five sections, each with its key pages; the card sits beside the guide, in ink. */
function DocsSections() {
  const tree = source.getPageTree()
  return (
    <section className="px-4 pt-14 pb-16 sm:px-6 md:pt-20 md:pb-24">
      <div className="mx-auto max-w-[1180px]">
        <SectionHead
          title={t("holding.docs.sections.title")}
          line={t("holding.docs.sections.line")}
        />
        <ul className="mt-10 grid gap-3 sm:grid-cols-2 md:mt-14 lg:grid-cols-3 lg:gap-4">
          {DOCS_SECTIONS.map(({ slug, pages }) => {
            const index = docsPage([slug])
            const folder = tree.children.find(
              (node) =>
                node.type === "folder" &&
                node.children.some((child) => child.type === "page" && child.url === index.url),
            )
            const count = source.getPages().filter((page) => page.slugs[0] === slug).length
            const wide = slug === "guide"
            const ink = slug === "card"
            return (
              <li key={slug} className={cn(wide && "sm:col-span-2")}>
                <div
                  className={cn(
                    "group relative flex h-full flex-col overflow-hidden rounded-xl p-6 sm:min-h-[300px] transition-[translate,box-shadow,border-color] duration-200 hover:-translate-y-0.5",
                    ink
                      ? "bg-ink text-on-ink"
                      : "border border-rule bg-card hover:border-ink/20 hover:shadow-lift",
                  )}
                >
                  {ink ? <span className="glow" /> : null}
                  <span className="relative flex items-start justify-between gap-3">
                    <span
                      aria-hidden
                      className={cn(
                        "grid size-11 place-items-center rounded-full [&_svg]:size-5",
                        ink ? "bg-on-ink/10" : "bg-wash",
                      )}
                    >
                      {folder?.type === "folder" ? folder.icon : null}
                    </span>
                    {ink ? null : (
                      <span
                        aria-hidden
                        className="grid size-9 shrink-0 place-items-center rounded-full bg-wash transition-colors group-hover:bg-ink group-hover:text-on-ink"
                      >
                        <ArrowUpRight className="size-4" />
                      </span>
                    )}
                  </span>
                  {ink ? (
                    <span
                      aria-hidden
                      className="pointer-events-none absolute -top-2 -right-14 w-[170px] rotate-[10deg] transition-transform duration-500 group-hover:rotate-[5deg] motion-reduce:transition-none sm:w-[190px]"
                    >
                      <CardFace className="ring-1 ring-white/10" />
                    </span>
                  ) : null}
                  <span className="relative mt-8 block">
                    {/* the title's link covers the card; the page links sit above it */}
                    <a
                      href={index.url}
                      className="font-display text-[26px] leading-tight font-semibold tracking-[-0.04em] after:absolute after:inset-0 after:content-['']"
                    >
                      {folder?.type === "folder" ? folder.name : index.data.title}
                    </a>
                    <span
                      className={cn(
                        "mt-1 block text-body-sm text-pretty",
                        ink ? "max-w-[78%] text-on-ink/65" : "text-mute",
                      )}
                    >
                      {folder?.type === "folder" ? folder.description : index.data.description}
                    </span>
                    <span
                      className={cn("label mt-2 block", ink ? "text-on-ink/45" : "text-second")}
                    >
                      {t("holding.docs.section.count", { count: String(count) })}
                    </span>
                  </span>
                  <ul
                    className={cn(
                      "relative z-10 mt-auto grid pt-6",
                      wide && "sm:grid-cols-2 sm:gap-x-6",
                    )}
                  >
                    {pages.map((slugTail) => {
                      const page = docsPage([slug, slugTail])
                      return (
                        <li key={slugTail}>
                          <a
                            href={page.url}
                            className={cn(
                              "flex items-center justify-between gap-3 border-t py-2.5 text-[15px] font-medium transition-colors",
                              ink
                                ? "border-on-ink/10 text-on-ink/80 hover:text-on-ink"
                                : "border-rule text-ink/80 hover:text-ink",
                            )}
                          >
                            {page.data.title}
                            <ArrowRight
                              aria-hidden
                              className={cn(
                                "size-3.5 shrink-0",
                                ink ? "text-on-ink/45" : "text-second",
                              )}
                            />
                          </a>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}

/** Four ways in: using Uchi, building on it, handing the docs to an AI, and checking it on Aevum. */
function DocsStart() {
  const cards = DOCS_START.map(({ label, page }) => {
    const doc = docsPage(page)
    return {
      label: t(label),
      title: doc.data.title,
      body: doc.data.description ?? "",
      href: doc.url,
    }
  })
  const [use, build, chain] = cards
  const ai = {
    label: t("holding.docs.start.ai"),
    title: t("holding.docs.ai.title"),
    body: t("holding.docs.ai.body"),
    href: "/llms-full.txt",
    ink: true,
  }
  return (
    <section className="px-4 pb-16 sm:px-6 md:pb-24">
      <div className="mx-auto max-w-[1180px]">
        <SectionHead title={t("holding.docs.start.title")} line={t("holding.docs.start.line")} />
        <ul className="mt-10 grid gap-3 sm:grid-cols-2 md:mt-12 lg:grid-cols-4 lg:gap-4">
          {[use, build, ai, chain].map((card) =>
            card ? (
              <li key={card.href}>
                <a
                  href={card.href}
                  className={cn(
                    "group relative flex h-full flex-col overflow-hidden rounded-xl p-6 sm:min-h-[240px] transition-[translate,box-shadow,border-color] duration-200 hover:-translate-y-0.5",
                    "ink" in card
                      ? "bg-ink text-on-ink"
                      : "border border-rule bg-card hover:border-ink/20 hover:shadow-lift",
                  )}
                >
                  {"ink" in card ? <span className="glow" /> : null}
                  <span className="relative flex items-start justify-between gap-3">
                    <span className={cn("label", "ink" in card ? "text-on-ink/55" : "text-mute")}>
                      {card.label}
                    </span>
                    <span
                      aria-hidden
                      className={cn(
                        "grid size-9 shrink-0 place-items-center rounded-full transition-colors",
                        "ink" in card
                          ? "bg-on-ink/10 group-hover:bg-on-ink group-hover:text-ink"
                          : "bg-wash group-hover:bg-ink group-hover:text-on-ink",
                      )}
                    >
                      {"ink" in card ? (
                        <FileText className="size-4" />
                      ) : (
                        <ArrowUpRight className="size-4" />
                      )}
                    </span>
                  </span>
                  <span className="relative mt-auto pt-8">
                    <span className="block font-display text-[22px] leading-tight font-semibold tracking-[-0.03em]">
                      {card.title}
                    </span>
                    <span
                      className={cn(
                        "mt-2 block text-body-sm text-pretty",
                        "ink" in card ? "text-on-ink/65" : "text-mute",
                      )}
                    >
                      {card.body}
                    </span>
                  </span>
                </a>
              </li>
            ) : null,
          )}
        </ul>
      </div>
    </section>
  )
}

/**
 * The first screen's proof: a real delivered bill (our first test payment) and the card, either side of the globe.
 * From 1024 px three columns; below it the receipt and the card overlap like two cards on a table.
 */
function Showcase() {
  return (
    <figure className="rise relative mx-auto mt-10 max-w-[1160px] px-4 [animation-delay:320ms] sm:mt-12 sm:px-6 lg:mt-10">
      <figcaption className="sr-only">{t("holding.scene")}</figcaption>
      <div className="relative h-[340px] sm:h-[400px] lg:grid lg:h-auto lg:grid-cols-[1fr_minmax(0,360px)_1fr] lg:items-start lg:gap-6">
        <Globe className="pointer-events-none absolute top-1/2 left-1/2 w-[440px] max-w-none -translate-x-1/2 -translate-y-1/2 opacity-50 sm:w-[560px] lg:static lg:order-2 lg:w-full lg:translate-x-0 lg:translate-y-0 lg:opacity-100" />
        <div className="absolute bottom-0 left-0 z-10 w-[88%] max-w-[360px] -rotate-2 sm:left-[6%] lg:static lg:order-1 lg:mt-8 lg:w-full lg:max-w-[340px] lg:rotate-[-4deg] lg:justify-self-end">
          <DeliveredCard />
        </div>
        <div className="absolute top-0 right-0 w-[74%] max-w-[340px] sm:right-[6%] lg:static lg:order-3 lg:mt-4 lg:w-full lg:max-w-[340px] lg:justify-self-start">
          <CardFace className="rotate-6 shadow-pop ring-1 ring-white/10 lg:rotate-[5deg]" />
        </div>
      </div>
    </figure>
  )
}

/** Our first test payment, 9 Dec: Ikeja Electric, ₦1,000, its token (masked). */
function DeliveredCard() {
  return (
    <div className="rounded-xl bg-card p-4 text-left text-ink shadow-pop sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <span className="label text-mute">{t("receipt.brand")}</span>
        <span className="delivered inline-flex items-center gap-1 rounded-full bg-delivered-surface px-2.5 py-1 text-[12px] font-semibold text-delivered">
          <Check className="size-3.5" aria-hidden />
          {t("status.delivered")}
        </span>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <LogoDisc src={BILLER_LOGO["ikeja-electric"]} eager className="size-11 ring-1 ring-rule" />
        <div className="min-w-0">
          <p className="font-semibold">{t("biller.ikeja-electric")}</p>
          <p className="amount text-body-sm text-mute">{t("holding.receipt.amount")}</p>
        </div>
      </div>
      <div className="mt-4 rounded-md border border-dashed border-input bg-paper px-3 py-2.5">
        <p className="label text-mute">{t("holding.receipt.tokenLabel")}</p>
        <p className="digits mt-1 text-[15px] whitespace-nowrap max-[359px]:text-[13px]">
          {t("holding.receipt.token")}
        </p>
      </div>
      <p className="mt-3 text-[12px] text-mute">{t("holding.receipt.note")}</p>
    </div>
  )
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex flex-col-reverse px-2">
      <dt className="mt-0.5 text-[12px] leading-4 text-mute sm:text-[13px]">{label}</dt>
      <dd className="font-display text-[24px] leading-none font-semibold tracking-[-0.04em] sm:text-[28px]">
        {value}
      </dd>
    </div>
  )
}

/** A section's head: the title left, its one line right (bottom-aligned), stacked on phones. */
function SectionHead({ title, line }: { title: string; line: string }) {
  return (
    <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between md:gap-10">
      <h2 className="max-w-[640px] font-display text-display-lg text-balance">{title}</h2>
      <p className="max-w-[400px] text-[17px] leading-7 text-pretty text-mute md:pb-1">{line}</p>
    </div>
  )
}

/** One path, step by step, each step linked to the transaction on Aevum that did it. */
function Proof({
  title,
  steps,
  ink = false,
  chip,
  className,
  children,
}: {
  title: string
  /** back: money came back (blue); refused: Aevum refused it and nothing moved (a wash disc with a ban). */
  steps: { text: string; tx: string; back?: boolean; refused?: boolean }[]
  ink?: boolean
  chip?: string
  className?: string
  children?: ReactNode
}) {
  return (
    <div
      className={cn(
        "relative overflow-hidden flex flex-col rounded-xl p-6 sm:p-7",
        ink ? "bg-ink text-on-ink" : "border border-rule bg-card",
        className,
      )}
    >
      {ink ? <span className="glow" /> : null}
      <p
        className={cn(
          "label relative flex items-center gap-2",
          ink ? "text-on-ink/55" : "text-mute",
        )}
      >
        {title}
        {chip ? (
          <span className="rounded-full bg-butter px-2 py-0.5 font-sans text-[11px] font-semibold tracking-normal text-ink normal-case">
            {chip}
          </span>
        ) : null}
      </p>
      <ol className="relative mt-6 flex flex-col">
        {steps.map((step, i) => (
          <li key={step.tx} className="relative flex gap-4 pb-6 last:pb-0">
            {i < steps.length - 1 ? (
              <span
                aria-hidden
                className={cn(
                  "absolute top-8 bottom-1 left-[13px] w-px",
                  ink ? "bg-on-ink/15" : "bg-rule",
                )}
              />
            ) : null}
            <span
              aria-hidden
              className={cn(
                "relative grid size-7 shrink-0 place-items-center rounded-full",
                step.back
                  ? "bg-refund text-white"
                  : step.refused
                    ? "bg-wash text-ink"
                    : ink
                      ? "bg-on-ink text-ink"
                      : "bg-ink text-on-ink",
              )}
            >
              {step.back ? (
                <RotateCcw className="size-3.5" />
              ) : step.refused ? (
                <Ban className="size-3.5" />
              ) : (
                <Check className="size-3.5" />
              )}
            </span>
            <span className="min-w-0 pt-0.5">
              <span className="block font-medium text-pretty">{step.text}</span>
              <a
                href={`${AEVUM_EXPLORER_URL}/tx/${step.tx}`}
                target="_blank"
                rel="noreferrer"
                className={cn(
                  "mt-1.5 inline-flex items-center gap-1.5 font-mono text-[12px] underline-offset-4 hover:underline",
                  ink ? "text-on-ink/60 hover:text-on-ink" : "text-mute hover:text-ink",
                )}
              >
                {/* phones: the hash alone, so the link stays on one line */}
                <span className="max-sm:sr-only">{t("payment.step.link")}</span>
                <span className="digits">
                  {step.tx.slice(0, 8)}…{step.tx.slice(-4)}
                </span>
                <ArrowUpRight className="size-3.5" aria-hidden />
                <span className="sr-only">{t("nav.newTab")}</span>
              </a>
            </span>
          </li>
        ))}
      </ol>
      {children}
    </div>
  )
}

/**
 * How long the card takes to say yes, the hold mined first, against how long the card issuer waits: the last approved
 * purchases when there are any (live), otherwise the 20 holds measured on 9 Dec, labelled as such.
 */
function HoldTiming({ live }: { live: CardTiming | null }) {
  const measured = !live?.count || live.medianMs === null || live.worstMs === null
  const { runs, issuerWaitMs } = CARD_HOLD_TIMING
  const medianMs = measured ? CARD_HOLD_TIMING.medianMs : (live.medianMs as number)
  const worstMs = measured ? CARD_HOLD_TIMING.worstMs : (live.worstMs as number)
  const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`
  return (
    <div className="relative mt-auto border-t border-on-ink/10 pt-6">
      <p className="label text-on-ink/55">
        {t(measured ? "holding.proof.card.timeLabel" : "holding.proof.card.liveLabel")}
      </p>
      <p className="amount mt-2 font-display text-[44px] leading-none font-semibold tracking-[-0.04em]">
        {secs(medianMs)}
      </p>
      {/* the bar is the issuer's wait; the solid part the median, the faint part up to the slowest */}
      <div aria-hidden className="relative mt-5 h-2 overflow-hidden rounded-full bg-on-ink/10">
        <span
          className="absolute inset-y-0 left-0 rounded-full bg-on-ink/25"
          style={{ width: `${Math.min(100, (worstMs / issuerWaitMs) * 100)}%` }}
        />
        <span
          className="absolute inset-y-0 left-0 rounded-full bg-live"
          style={{ width: `${(medianMs / issuerWaitMs) * 100}%` }}
        />
      </div>
      <p className="mt-3 text-body-sm text-on-ink/65 text-pretty">
        {measured
          ? t("holding.proof.card.time", {
              runs: String(runs),
              worst: secs(worstMs),
              limit: secs(issuerWaitMs),
            })
          : t("holding.proof.card.live", {
              count: String(live?.count ?? 0),
              worst: secs(worstMs),
              limit: secs(issuerWaitMs),
            })}
      </p>
    </div>
  )
}
