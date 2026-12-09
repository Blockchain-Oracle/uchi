import {
  AEVUM_EXPLORER_URL,
  APP_ORIGIN,
  BILL_KINDS,
  type BillerId,
  type BillKind,
  CARD_HOLD_TIMING,
  DOCS_ORIGIN,
  type HostRole,
  hostRole,
  MCP_ORIGIN,
  NIGERIA_BILLERS,
  QDAY_SITE_URL,
  SITE_ORIGIN,
  WALK_PROOF,
} from "@uchi/config"
import { type MessageKey, t } from "@uchi/i18n"
import { ArrowRight, ArrowUpRight, Check, RotateCcw } from "lucide-react"
import { headers } from "next/headers"
import Image from "next/image"
import type { ReactNode } from "react"
import { CardFace } from "@/components/app/card-teaser"
import { LogoDisc, LogoStack } from "@/components/coin"
import { Globe } from "@/components/globe"
import { UchiMark, Wordmark } from "@/components/uchi-mark"
import { LiveDot, SoonChip } from "@/components/ui/panel"
import { TestNetworkChip } from "@/components/ui/qday"
import { cn } from "@/lib/app/cn"
import { BILLER_LOGO, QDAY_LOGO } from "@/lib/biller-logos"

type Role = Exclude<HostRole, "www">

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

const NAV: readonly { role: Role; href: string; label: MessageKey }[] = [
  { role: "site", href: SITE_ORIGIN, label: "nav.site" },
  { role: "app", href: APP_ORIGIN, label: "nav.app" },
  { role: "mcp", href: MCP_ORIGIN, label: "nav.mcp" },
  { role: "docs", href: DOCS_ORIGIN, label: "nav.docs" },
]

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
}

export default async function HoldingPage() {
  const hostname = (await headers()).get("host")
  const host = hostRole(hostname)
  const role: Role = host === "www" ? "site" : host
  const lines = LINES[role]
  // the app lives on its own host in production; on this origin elsewhere
  const app = hostname?.endsWith("uchipay.xyz") ? APP_ORIGIN : "/app"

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
                <a
                  href={`${app}/pay`}
                  className="inline-flex h-11 items-center gap-2 rounded-full bg-on-ink px-4 text-[15px] font-semibold text-ink transition-transform active:translate-y-px sm:h-12 sm:px-6 sm:text-base"
                >
                  {t("holding.cta.try")}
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
          <Stat value={String(BRANDS.length)} label={t("holding.stat.billers")} />
          <Stat value={t("holding.stat.fee")} label={t("holding.stat.feeLabel")} />
          <Stat value={t("holding.stat.passkey")} label={t("holding.stat.passkeyLabel")} />
        </dl>
      </div>

      <section className="px-4 pt-14 pb-16 sm:px-6 md:pt-20 md:pb-24">
        <div className="mx-auto max-w-[1180px]">
          <SectionHead title={t("holding.kinds.title")} line={t("holding.kinds.body")} />
          <ul className="mt-10 grid gap-3 sm:grid-cols-2 md:mt-14 lg:grid-cols-3 lg:gap-4">
            {BILL_KINDS.map((kind) => {
              const billers = NIGERIA_BILLERS[kind]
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
                <span className="relative flex items-start justify-between gap-3">
                  <SoonChip label={t("home.card.soon")} />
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
          <div className="mt-10 grid gap-3 md:mt-12 lg:grid-cols-[1.25fr_1fr] lg:gap-4">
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
              <HoldTiming />
            </Proof>
          </div>
        </div>
      </section>

      <footer className="px-2.5 pb-2.5">
        <div className="mx-auto flex flex-col gap-6 rounded-frame bg-ink px-6 py-8 text-on-ink md:flex-row md:items-center md:justify-between md:px-10">
          <a href={SITE_ORIGIN} className="flex items-center gap-2.5" aria-label={t("brand.home")}>
            <UchiMark className="size-8 [&_rect]:fill-on-ink [&_path]:stroke-ink" />
            <Wordmark />
          </a>
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-[15px] text-on-ink/65">
            {NAV.map((item) => (
              <li key={item.role}>
                <a href={item.href} className="transition-colors hover:text-on-ink">
                  {t(item.label)}
                </a>
              </li>
            ))}
          </ul>
          <a
            href={QDAY_SITE_URL}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-2 text-[14px] text-on-ink/65 transition-colors hover:text-on-ink"
          >
            {t("holding.builtOn")}
            <Image
              src={QDAY_LOGO}
              alt={t("brand.qday")}
              width={73}
              height={24}
              className="h-4 w-auto invert"
            />
            <span className="sr-only">{t("nav.newTab")}</span>
          </a>
          <p className="text-[14px] text-on-ink/50">{t("holding.footer")}</p>
        </div>
      </footer>
    </>
  )
}

/** The paper notch at the top of the ink hero holds the addresses; phones fold them into a menu. */
function Nav({ role, app }: { role: Role; app: string }) {
  return (
    <header className="relative z-20 flex h-[76px] items-center justify-between gap-3 px-5 sm:px-8 lg:px-12">
      <a href={SITE_ORIGIN} aria-label={t("brand.home")} className="text-on-ink">
        <Wordmark className="text-[26px]" />
      </a>

      <nav
        aria-label={t("nav.label")}
        className={cn(
          "absolute top-0 left-1/2 hidden -translate-x-1/2 bg-paper px-10 pt-3.5 pb-4 lg:block",
          "[clip-path:polygon(0_0,100%_0,calc(100%-22px)_100%,22px_100%)]",
        )}
      >
        <ul className="flex items-center gap-1">
          {NAV.map((item) => (
            <li key={item.role}>
              <a
                href={item.href}
                aria-current={item.role === role ? "page" : undefined}
                className="inline-flex h-10 items-center rounded-full px-4 text-[15px] font-medium text-mute transition-colors hover:text-ink aria-[current=page]:border aria-[current=page]:border-rule aria-[current=page]:bg-wash aria-[current=page]:text-ink"
              >
                {t(item.label)}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="flex items-center gap-2">
        <TestNetworkChip mark onInk className="mr-1 sm:mr-2" />
        <a
          href={app}
          className="hidden h-11 items-center rounded-full bg-on-ink px-5 text-[15px] font-semibold text-ink shadow-[0_8px_30px_-8px_color-mix(in_oklab,var(--color-live)_60%,transparent)] transition-transform active:translate-y-px sm:inline-flex"
        >
          {t("holding.cta.app")}
        </a>
        {/* Below 1024 px the addresses fold into a menu: a native disclosure, so it works without script. */}
        <details className="menu relative lg:hidden">
          <summary
            aria-label={t("nav.menu")}
            className="grid size-11 cursor-pointer place-items-center rounded-full bg-on-ink/10 text-on-ink"
          >
            <svg viewBox="0 0 20 20" className="menu-closed size-5" aria-hidden>
              <path
                d="M3.5 7h13M3.5 13h13"
                className="fill-none stroke-current"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
            <svg viewBox="0 0 20 20" className="menu-open size-5" aria-hidden>
              <path
                d="m5 5 10 10M15 5 5 15"
                className="fill-none stroke-current"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </summary>
          <ul className="absolute top-[calc(100%+8px)] right-0 w-60 rounded-xl border border-rule bg-card p-2 text-ink shadow-pop">
            {NAV.map((item) => (
              <li key={item.role}>
                <a
                  href={item.href}
                  aria-current={item.role === role ? "page" : undefined}
                  className="flex h-12 items-center rounded-lg px-4 font-medium hover:bg-wash aria-[current=page]:bg-wash"
                >
                  {t(item.label)}
                </a>
              </li>
            ))}
            <li className="mt-1 border-t border-rule px-4 pt-3 pb-2">
              <TestNetworkChip mark />
            </li>
          </ul>
        </details>
      </div>
    </header>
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
          <p className="mt-7 flex justify-center max-lg:hidden">
            <SoonChip label={t("holding.card.caption")} />
          </p>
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
  children,
}: {
  title: string
  steps: { text: string; tx: string; back?: boolean }[]
  ink?: boolean
  children?: ReactNode
}) {
  return (
    <div
      className={cn(
        "relative overflow-hidden flex flex-col rounded-xl p-6 sm:p-7",
        ink ? "bg-ink text-on-ink" : "border border-rule bg-card",
      )}
    >
      {ink ? <span className="glow" /> : null}
      <p className={cn("label relative", ink ? "text-on-ink/55" : "text-mute")}>{title}</p>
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
                  : ink
                    ? "bg-on-ink text-ink"
                    : "bg-ink text-on-ink",
              )}
            >
              {step.back ? <RotateCcw className="size-3.5" /> : <Check className="size-3.5" />}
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

/** How long a card hold took to be mined, against how long the card issuer waits: measured, 9 Dec. */
function HoldTiming() {
  const { runs, medianMs, worstMs, issuerWaitMs } = CARD_HOLD_TIMING
  const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`
  return (
    <div className="relative mt-auto border-t border-on-ink/10 pt-6">
      <p className="label text-on-ink/55">{t("holding.proof.card.timeLabel")}</p>
      <p className="amount mt-2 font-display text-[44px] leading-none font-semibold tracking-[-0.04em]">
        {secs(medianMs)}
      </p>
      {/* the bar is the issuer's wait; the solid part the median, the faint part up to the slowest */}
      <div aria-hidden className="relative mt-5 h-2 overflow-hidden rounded-full bg-on-ink/10">
        <span
          className="absolute inset-y-0 left-0 rounded-full bg-on-ink/25"
          style={{ width: `${(worstMs / issuerWaitMs) * 100}%` }}
        />
        <span
          className="absolute inset-y-0 left-0 rounded-full bg-live"
          style={{ width: `${(medianMs / issuerWaitMs) * 100}%` }}
        />
      </div>
      <p className="mt-3 text-body-sm text-on-ink/65 text-pretty">
        {t("holding.proof.card.time", {
          runs: String(runs),
          worst: secs(worstMs),
          limit: secs(issuerWaitMs),
        })}
      </p>
    </div>
  )
}
