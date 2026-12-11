import {
  APP_ORIGIN,
  DOCS_ORIGIN,
  type HostRole,
  MCP_ORIGIN,
  QDAY_SITE_URL,
  SITE_ORIGIN,
} from "@uchi/config"
import { lang, type MessageKey, t } from "@uchi/i18n"
import Image from "next/image"
import { LangChoices, LangSelect } from "@/components/lang-switch"
import { UchiMark, Wordmark } from "@/components/uchi-mark"
import { TestNetworkChip } from "@/components/ui/qday"
import { cn } from "@/lib/app/cn"
import { QDAY_LOGO } from "@/lib/biller-logos"

export type Role = Exclude<HostRole, "www">

export const NAV: readonly { role: Role; href: string; label: MessageKey }[] = [
  { role: "site", href: SITE_ORIGIN, label: "nav.site" },
  { role: "app", href: APP_ORIGIN, label: "nav.app" },
  { role: "mcp", href: MCP_ORIGIN, label: "nav.mcp" },
  { role: "docs", href: DOCS_ORIGIN, label: "nav.docs" },
]

/** The site's own pages beside the four addresses, in the foot only (S07). */
const MORE: readonly { href: string; label: MessageKey }[] = [
  { href: `${SITE_ORIGIN}/demo`, label: "nav.demo" },
  { href: `${SITE_ORIGIN}/status`, label: "nav.status" },
  { href: `${SITE_ORIGIN}/terms`, label: "nav.terms" },
  { href: `${SITE_ORIGIN}/privacy`, label: "nav.privacy" },
]

/**
 * Where the notch shows, per language: Swahili's addresses run about a third longer than English's, so it keeps the
 * menu up to 1280 px. Written out whole, so Tailwind sees every class.
 */
const NOTCH = {
  wide: { header: "xl:grid", nav: "xl:block", menu: "xl:hidden" },
  normal: { header: "lg:grid", nav: "lg:block", menu: "lg:hidden" },
} as const

/**
 * The paper notch at the top of the ink hero holds the addresses; phones fold them into a menu. The header is three
 * columns where the notch shows, so the notch sits in the middle while both sides fit and moves aside (never under the
 * buttons) when a language's words run long. A page that is none of the four (Status, Terms) passes `current={false}`,
 * so no address reads as the one you're on.
 */
export function Nav({ role, app, current = true }: { role: Role; app: string; current?: boolean }) {
  const at = NOTCH[lang() === "sw" ? "wide" : "normal"]
  return (
    <header
      className={cn(
        "relative z-20 flex h-[76px] grid-cols-[minmax(max-content,1fr)_auto_minmax(max-content,1fr)] items-center justify-between gap-3 px-5 sm:px-8 lg:px-12",
        at.header,
      )}
    >
      <a href={SITE_ORIGIN} aria-label={t("brand.home")} className="justify-self-start text-on-ink">
        <Wordmark className="text-[26px]" />
      </a>

      <nav
        aria-label={t("nav.label")}
        className={cn(
          "hidden self-start bg-paper px-10 pt-3.5 pb-4",
          "[clip-path:polygon(0_0,100%_0,calc(100%-22px)_100%,22px_100%)]",
          at.nav,
        )}
      >
        <ul className="flex items-center gap-1">
          {NAV.map((item) => (
            <li key={item.role}>
              <a
                href={item.href}
                aria-current={current && item.role === role ? "page" : undefined}
                className="inline-flex h-10 items-center rounded-full px-4 text-[15px] font-medium text-mute transition-colors hover:text-ink aria-[current=page]:border aria-[current=page]:border-rule aria-[current=page]:bg-wash aria-[current=page]:text-ink"
              >
                {t(item.label)}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="flex items-center gap-2 justify-self-end">
        {/* Below 380 px French and Swahili's longer chip leaves no room for the mark: the menu shows it there. */}
        <TestNetworkChip mark onInk className="mr-1 sm:mr-2" markClassName="max-[379px]:hidden" />
        <LangSelect onInk className="max-sm:hidden" />
        <a
          href={app}
          className="hidden h-11 items-center rounded-full bg-on-ink px-5 text-[15px] font-semibold whitespace-nowrap text-ink shadow-[0_8px_30px_-8px_color-mix(in_oklab,var(--color-live)_60%,transparent)] transition-transform active:translate-y-px sm:inline-flex"
        >
          {t("holding.cta.app")}
        </a>
        {/* Where the notch doesn't show, the addresses fold into a menu: a native disclosure, so it works without script. */}
        <details className={cn("menu relative", at.menu)}>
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
                  aria-current={current && item.role === role ? "page" : undefined}
                  className="flex h-12 items-center rounded-lg px-4 font-medium hover:bg-wash aria-[current=page]:bg-wash"
                >
                  {t(item.label)}
                </a>
              </li>
            ))}
            <li className="mt-1 border-t border-rule px-2.5 pt-2.5">
              <LangChoices />
            </li>
            <li className="px-4 pt-3 pb-2">
              <TestNetworkChip mark />
            </li>
          </ul>
        </details>
      </div>
    </header>
  )
}

/** The site's foot: the mark, the four addresses and what it's built on. */
export function SiteFooter() {
  return (
    <footer className="px-2.5 pb-2.5">
      <div className="mx-auto flex flex-col gap-6 rounded-frame bg-ink px-6 py-8 text-on-ink md:px-10 lg:flex-row lg:items-center lg:justify-between">
        <a href={SITE_ORIGIN} className="flex items-center gap-2.5" aria-label={t("brand.home")}>
          <UchiMark className="size-8 [&_rect]:fill-on-ink [&_path]:stroke-ink" />
          <Wordmark />
        </a>
        <ul className="flex flex-wrap gap-x-6 gap-y-2 text-[15px] text-on-ink/65">
          {[...NAV, ...MORE].map((item) => (
            <li key={item.href}>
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
        <div className="flex flex-col gap-3 md:items-end">
          <LangChoices onInk className="-ml-1 md:-mr-1 md:ml-0" />
          <p className="text-[14px] text-on-ink/50">{t("holding.footer")}</p>
        </div>
      </div>
    </footer>
  )
}
