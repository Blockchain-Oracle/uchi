import {
  APP_ORIGIN,
  BILL_KINDS,
  type BillerId,
  type BillKind,
  DOCS_ORIGIN,
  type HostRole,
  hostRole,
  MCP_ORIGIN,
  NIGERIA_BILLERS,
  QDAY_SITE_URL,
  SITE_ORIGIN,
} from "@uchi/config"
import { type MessageKey, t } from "@uchi/i18n"
import { headers } from "next/headers"
import Image from "next/image"
import { Coin, LogoStack } from "@/components/coin"
import { Globe } from "@/components/globe"
import { UchiMark } from "@/components/uchi-mark"
import { BILLER_LOGO, QDAY_LOGO } from "@/lib/biller-logos"

type Role = Exclude<HostRole, "www">

/** Each address shows its own headline; `www` reads as the site. */
const LINES: Record<Role, { start: MessageKey; end: MessageKey; body: MessageKey }> = {
  site: {
    start: "holding.site.titleStart",
    end: "holding.site.titleEnd",
    body: "holding.site.body",
  },
  app: { start: "holding.app.titleStart", end: "holding.app.titleEnd", body: "holding.app.body" },
  mcp: { start: "holding.mcp.titleStart", end: "holding.mcp.titleEnd", body: "holding.mcp.body" },
  docs: {
    start: "holding.docs.titleStart",
    end: "holding.docs.titleEnd",
    body: "holding.docs.body",
  },
}

const NAV: readonly { role: Role; href: string; label: MessageKey }[] = [
  { role: "site", href: SITE_ORIGIN, label: "nav.site" },
  { role: "app", href: APP_ORIGIN, label: "nav.app" },
  { role: "mcp", href: MCP_ORIGIN, label: "nav.mcp" },
  { role: "docs", href: DOCS_ORIGIN, label: "nav.docs" },
]

/** One pastel per kind of bill (design/DESIGN.md § Bill kinds); spans keep the rows even. */
const KIND_CARD: Record<BillKind, string> = {
  electricity: "bg-butter md:col-span-2 lg:col-span-1",
  airtime: "bg-blush md:col-span-2 lg:col-span-1",
  data: "bg-ice md:col-span-2 lg:col-span-1",
  tv: "bg-lavender md:col-span-3 lg:col-span-1",
  exam: "bg-mint col-span-2 md:col-span-3 lg:col-span-1",
}

/** One entry per brand for the logo band: data plans repeat their network, so they're left out. */
const BRANDS: readonly BillerId[] = [
  ...NIGERIA_BILLERS.electricity,
  ...NIGERIA_BILLERS.airtime,
  ...NIGERIA_BILLERS.tv,
  ...NIGERIA_BILLERS.exam,
]

/** The headline's glyph: one real biller each for light, airtime and TV. */
const HEADLINE_LOGOS = [BILLER_LOGO["ikeja-electric"], BILLER_LOGO.mtn, BILLER_LOGO.dstv]

const LOGOS_PER_CARD = 3

export default async function HoldingPage() {
  const host = hostRole((await headers()).get("host"))
  const role: Role = host === "www" ? "site" : host
  const lines = LINES[role]

  return (
    <>
      <div className="bg-sky pt-[72px] md:pt-[88px]">
        <header className="fixed inset-x-0 top-0 z-30 px-3 pt-3 md:px-6 md:pt-4">
          <nav
            aria-label={t("nav.label")}
            className="mx-auto flex h-[60px] max-w-[1240px] items-center justify-between gap-4 rounded-[20px] bg-white pr-2.5 pl-4 shadow-nav md:h-[72px] md:rounded-[24px] md:pr-3 md:pl-6"
          >
            <a
              href={SITE_ORIGIN}
              className="flex items-center gap-2.5"
              aria-label={t("brand.home")}
            >
              <UchiMark className="size-8" />
              <span className="font-display text-[22px] font-semibold tracking-[-0.03em]">
                {t("brand.name")}
              </span>
            </a>
            <ul className="hidden items-center gap-1 md:flex">
              {NAV.map((item) => (
                <li key={item.role}>
                  <a
                    href={item.href}
                    aria-current={item.role === role ? "page" : undefined}
                    className="rounded-full px-4 py-2 text-[15px] font-medium text-slate transition-colors hover:text-ink aria-[current=page]:bg-mist aria-[current=page]:text-ink"
                  >
                    {t(item.label)}
                  </a>
                </li>
              ))}
            </ul>
            <a
              href={QDAY_SITE_URL}
              target="_blank"
              rel="noreferrer"
              className="flex h-11 items-center gap-2.5 rounded-full bg-mist pr-4 pl-3.5 text-[14px] font-medium text-slate transition-colors hover:text-ink md:h-12"
            >
              <Image
                src={QDAY_LOGO}
                alt="QDay"
                width={73}
                height={24}
                loading="eager"
                className="h-[18px] w-auto"
              />
              <span aria-hidden className="h-4 w-px bg-line-strong" />
              <span className="hidden sm:inline">{t("nav.network")}</span>
              <span className="sm:hidden">{t("nav.networkShort")}</span>
              <span className="sr-only">{t("nav.newTab")}</span>
            </a>
          </nav>
        </header>

        <main className="mx-auto max-w-[1320px] px-3 md:px-6">
          <div className="flex flex-col items-center pt-14 text-center md:pt-24">
            <h1 className="rise max-w-[1100px] font-display text-[40px] leading-[1.08] font-medium tracking-[-0.03em] md:text-[64px] lg:text-[72px] lg:leading-none">
              {t(lines.start)}{" "}
              <span className="mx-0.5 inline-flex -translate-y-[0.06em] align-middle">
                <LogoStack
                  logos={HEADLINE_LOGOS}
                  size="size-[0.78em]"
                  overlap="-ml-[0.24em]"
                  eager
                />
              </span>{" "}
              <span className="whitespace-nowrap">{t(lines.end)}</span>
            </h1>
            <p className="rise mt-5 max-w-[600px] text-[16px] leading-6 text-slate [animation-delay:120ms] md:mt-6 md:text-[20px] md:leading-7">
              {t(lines.body)}
            </p>
            <p className="rise mt-8 inline-flex items-center gap-2.5 rounded-full bg-white py-3 pr-5 pl-4 text-[15px] font-medium shadow-card [animation-delay:240ms]">
              <span aria-hidden className="relative flex size-2.5">
                <span className="status-ping absolute inset-0 rounded-full bg-go" />
                <span className="relative size-2.5 rounded-full bg-go" />
              </span>
              {t("holding.status")}
            </p>
          </div>

          <figure className="rise relative mt-10 h-[600px] overflow-hidden rounded-[56px] bg-violet [animation-delay:360ms] md:mt-16 md:h-[580px] md:rounded-[120px] lg:h-[620px] lg:rounded-[200px]">
            <figcaption className="sr-only">{t("holding.scene")}</figcaption>
            <Globe className="absolute top-[76px] left-1/2 w-[560px] max-w-none -translate-x-1/2 md:top-[88px] md:w-[700px] lg:top-[72px] lg:w-[860px]" />

            <Coin
              src={BILLER_LOGO.mtn}
              tilt={-10}
              delay={0}
              className="top-[5%] left-[7%] size-16 md:top-[9%] md:left-[12%] md:size-24 lg:size-28"
            />
            <Coin
              src={BILLER_LOGO.dstv}
              tilt={8}
              delay={1400}
              className="top-[7%] right-[7%] size-14 md:top-[11%] md:right-[12%] md:size-24 lg:size-[104px]"
            />
            <Coin
              src={BILLER_LOGO.airtel}
              tilt={12}
              delay={700}
              className="top-[36%] -left-[3%] size-16 md:top-[44%] md:left-[3%] md:size-28 lg:size-32"
            />
            <Coin
              src={BILLER_LOGO.glo}
              tilt={-8}
              delay={2100}
              className="top-[40%] -right-[3%] size-16 md:top-[52%] md:right-[4%] md:size-28"
            />

            <div className="absolute inset-x-0 bottom-6 flex flex-col items-center px-4 md:bottom-12 md:flex-row md:justify-center">
              <p className="delivered relative z-10 -mb-5 rounded-full bg-lime px-6 py-3 font-display text-[22px] font-semibold tracking-[-0.02em] shadow-float md:-mr-7 md:mb-0 md:px-9 md:py-4 md:text-[28px]">
                {t("holding.delivered")}
              </p>
              <div className="w-full max-w-[330px] rounded-[20px] bg-white px-4 pt-7 pb-4 text-left shadow-float md:w-[340px] md:pt-4 md:pl-11">
                <div className="flex items-center gap-3">
                  <Image
                    src={BILLER_LOGO["ikeja-electric"]}
                    alt=""
                    width={128}
                    height={128}
                    loading="eager"
                    className="size-10 rounded-full object-cover ring-1 ring-line"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-display text-[17px] font-semibold tracking-[-0.01em]">
                      {t("biller.ikeja-electric")}
                    </p>
                    <p className="text-[13px] text-slate">{t("holding.receipt.amount")}</p>
                  </div>
                  <span className="grid size-7 place-items-center rounded-full bg-go">
                    <svg viewBox="0 0 16 16" className="size-4" aria-hidden>
                      <path
                        d="m4 8.5 2.6 2.5L12 5.5"
                        className="fill-none stroke-white"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                </div>
                <div className="mt-3 rounded-xl bg-mist px-3 py-2.5">
                  <p className="text-[11px] font-medium tracking-[0.06em] text-slate uppercase">
                    {t("holding.receipt.tokenLabel")}
                  </p>
                  <p className="font-mono text-[15px] font-medium tracking-[0.02em] whitespace-nowrap">
                    {t("holding.receipt.token")}
                  </p>
                </div>
                <p className="mt-2.5 text-[12px] text-slate">{t("holding.receipt.note")}</p>
              </div>
            </div>
          </figure>
        </main>
      </div>

      <section aria-label={t("holding.billers")} className="py-10 md:py-14">
        <div className="marquee overflow-hidden">
          <ul className="marquee-track flex w-max">
            {(["first", "second"] as const).map((copy) =>
              BRANDS.map((id) => (
                <li
                  key={`${copy}-${id}`}
                  aria-hidden={copy === "second" || undefined}
                  className="flex shrink-0 items-center gap-3 pr-12 md:pr-16"
                >
                  <Image
                    src={BILLER_LOGO[id]}
                    alt=""
                    width={128}
                    height={128}
                    className="size-9 rounded-full bg-white object-cover md:size-11"
                  />
                  <span className="font-display text-[22px] font-medium tracking-[-0.02em] whitespace-nowrap text-ink/45 md:text-[28px]">
                    {t(`biller.${id}`)}
                  </span>
                </li>
              )),
            )}
          </ul>
        </div>
      </section>

      <section className="pb-20 md:pb-28">
        <div className="mx-auto max-w-[1240px] px-4 md:px-6">
          <h2 className="mx-auto max-w-[760px] text-center text-balance font-display text-[32px] leading-[1.1] font-medium tracking-[-0.03em] md:text-[48px]">
            {t("holding.kinds.title")}
          </h2>
          <p className="mx-auto mt-4 max-w-[560px] text-center text-[16px] leading-6 text-slate md:text-[18px] md:leading-7">
            {t("holding.kinds.body")}
          </p>
          <ul className="mt-10 grid grid-cols-2 gap-3 md:mt-14 md:grid-cols-6 md:gap-4 lg:grid-cols-5">
            {BILL_KINDS.map((kind) => {
              const billers = NIGERIA_BILLERS[kind]
              const logos = [...new Set(billers.map((id) => BILLER_LOGO[id]))]
              const more = logos.length - LOGOS_PER_CARD
              return (
                <li
                  key={kind}
                  className={`flex min-h-[200px] flex-col justify-between gap-8 rounded-card p-5 md:min-h-[240px] md:p-6 ${KIND_CARD[kind]}`}
                >
                  <LogoStack
                    logos={logos.slice(0, LOGOS_PER_CARD)}
                    more={more > 0 ? t("holding.more", { count: more }) : undefined}
                    size="size-10 md:size-12"
                  />
                  <div>
                    <h3 className="font-display text-[24px] font-medium tracking-[-0.02em] md:text-[28px]">
                      {t(`holding.kind.${kind}`)}
                    </h3>
                    <p className="mt-1 text-[14px] text-slate md:text-[15px]">
                      {t(`holding.kindCount.${kind}`, { count: billers.length })}
                    </p>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1240px] flex-col gap-6 px-4 py-8 md:flex-row md:items-center md:justify-between md:px-6">
          <a href={SITE_ORIGIN} className="flex items-center gap-2.5" aria-label={t("brand.home")}>
            <UchiMark className="size-7" />
            <span className="font-display text-[19px] font-semibold tracking-[-0.03em]">
              {t("brand.name")}
            </span>
          </a>
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-[15px] text-slate">
            {NAV.map((item) => (
              <li key={item.role}>
                <a href={item.href} className="transition-colors hover:text-ink">
                  {t(item.label)}
                </a>
              </li>
            ))}
          </ul>
          <a
            href={QDAY_SITE_URL}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-2 text-[14px] text-slate transition-colors hover:text-ink"
          >
            {t("holding.builtOn")}
            <Image src={QDAY_LOGO} alt="QDay" width={73} height={24} className="h-4 w-auto" />
            <span className="sr-only">{t("nav.newTab")}</span>
          </a>
          <p className="text-[14px] text-slate">{t("holding.footer")}</p>
        </div>
      </footer>
    </>
  )
}
