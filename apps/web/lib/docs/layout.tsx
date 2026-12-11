import { APP_ORIGIN, MCP_ORIGIN, REPO_URL, SITE_ORIGIN } from "@uchi/config"
import { t } from "@uchi/i18n"
import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared"
import { ArrowUpRight } from "lucide-react"
import { Wordmark } from "@/components/uchi-mark"

/**
 * The docs' top bar: the wordmark with "Docs", the way back to the site, the AI apps page and Status, GitHub, and
 * one filled action into the app (ink, the same as the site's Open the app). Light only: no theme switch.
 */
export function docsOptions(): BaseLayoutProps {
  return {
    githubUrl: REPO_URL,
    themeSwitch: { enabled: false },
    nav: {
      title: (
        <span className="inline-flex items-baseline gap-2">
          <Wordmark className="text-[24px]" />
          <span className="font-mono text-[11px] tracking-[0.08em] text-mute uppercase">
            {t("nav.docs")}
          </span>
        </span>
      ),
      url: "/docs",
    },
    links: [
      { text: t("nav.site"), url: SITE_ORIGIN, on: "menu", external: true },
      { text: t("nav.mcp"), url: MCP_ORIGIN, on: "menu", external: true },
      { text: t("nav.status"), url: `${SITE_ORIGIN}/status`, on: "menu", external: true },
      {
        type: "custom",
        on: "nav",
        children: (
          <a
            href={APP_ORIGIN}
            className="inline-flex h-9 items-center gap-1 rounded-full bg-ink px-4 text-[14px] font-semibold whitespace-nowrap text-on-ink transition-opacity hover:opacity-90"
          >
            {t("holding.cta.app")}
            <ArrowUpRight className="size-4" aria-hidden />
          </a>
        ),
      },
      { text: t("holding.cta.app"), url: APP_ORIGIN, on: "menu", external: true },
    ],
  }
}
