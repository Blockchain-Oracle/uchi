import { AEVUM_EXPLORER_URL, DEMO_FILM, MCP_ORIGIN } from "@uchi/config"
import { localeTag, type MessageKey, t } from "@uchi/i18n"
import {
  ArrowRight,
  ArrowUpRight,
  Ban,
  Check,
  FileSignature,
  OctagonX,
  Play,
  ShieldCheck,
} from "lucide-react"
import type { Metadata, Route } from "next"
import Link from "next/link"
import type { ReactNode } from "react"
import { CardFace } from "@/components/app/card-teaser"
import { LogoDisc, LogoStack } from "@/components/coin"
import { appBase, SitePage } from "@/components/site/site-page"
import { cn } from "@/lib/app/cn"
import { BILLER_LOGO } from "@/lib/biller-logos"

export function generateMetadata(): Metadata {
  return { title: t("demo.meta"), description: t("demo.lead") }
}

type Try = { key: "meter" | "card" | "invoice" | "ai"; href: string; art: ReactNode }

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`

/** A chapter link: the same page with the start time, so a moment can be shared and the player begins there. */
const at = (s: number) => `/demo?t=${s}#film` as Route

const PROOF_ICON = {
  held: Check,
  delivered: Check,
  allowed: ShieldCheck,
  refused: Ban,
  stopped: OctagonX,
}

/**
 * `/demo` (acceptance/S07.md D-S07-10): the film first, played here from YouTube (the no-cookie player, so nothing is
 * set until Play) with chapters that are links (/demo?t=135), read on the server so the right start is in the HTML;
 * then four real things to try, each opening the app on the test network; then what the film recorded on Aevum.
 */
export default async function Demo({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const app = await appBase()
  const asked = Number((await searchParams).t)
  const start = Number.isInteger(asked) && asked > 0 && asked < DEMO_FILM.seconds ? asked : null
  const playing = start === null ? null : DEMO_FILM.chapters.findLast((c) => start >= c.at)
  // YouTube refuses an embed that arrives without a referrer (error 153): the frame sends the site's origin.
  const src = `https://www.youtube-nocookie.com/embed/${DEMO_FILM.videoId}?rel=0&modestbranding=1${
    start === null ? "" : `&start=${start}&autoplay=1`
  }`
  const recorded = new Intl.DateTimeFormat(localeTag(), {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(DEMO_FILM.recorded))

  const tries: Try[] = [
    {
      key: "meter",
      href: `${app}/pay`,
      art: (
        <LogoDisc src={BILLER_LOGO["ikeja-electric"]} className="size-16 ring-[3px] ring-white" />
      ),
    },
    {
      key: "card",
      href: `${app}/card`,
      // the card as an object, its foot under the panel's edge
      art: (
        <span className="block w-[184px] translate-y-6 -rotate-6 transition-transform duration-300 group-hover:-rotate-3 motion-reduce:transition-none">
          <CardFace />
        </span>
      ),
    },
    {
      key: "invoice",
      href: `${app}/invoices/new`,
      art: (
        <span className="grid size-16 place-items-center rounded-full bg-card ring-[3px] ring-white">
          <FileSignature className="size-6" aria-hidden />
        </span>
      ),
    },
    {
      key: "ai",
      href: MCP_ORIGIN,
      art: (
        <LogoStack
          logos={["/logos/claude.svg", "/logos/chatgpt.svg"]}
          size="size-16"
          overlap="-ml-3"
        />
      ),
    },
  ]
  return (
    <SitePage title={t("demo.title")} lead={t("demo.lead")}>
      {/* one white tile: the film at the page's full width, its chapters under it */}
      <section
        id="film"
        aria-label={t("demo.film.frame")}
        className="scroll-mt-4 rounded-xl border border-rule bg-card p-2.5"
      >
        <figure className="flex min-w-0 flex-col gap-3">
          <iframe
            key={start ?? "top"}
            className="aspect-video w-full rounded-lg bg-ink"
            src={src}
            title={t("demo.film.frame")}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
          <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-2 pb-1.5 text-body-md">
            <span className="label text-mute">
              {t("demo.film.label", { length: clock(DEMO_FILM.seconds) })}
            </span>
            <a
              href={`https://youtu.be/${DEMO_FILM.videoId}`}
              target="_blank"
              rel="noopener"
              className="inline-flex items-center gap-1 font-semibold text-ink underline-offset-4 hover:underline"
            >
              {t("demo.film.youtube")}
              <ArrowUpRight className="size-4" aria-hidden />
              <span className="sr-only">{t("nav.newTab")}</span>
            </a>
          </figcaption>
        </figure>

        <nav
          aria-label={t("demo.film.chapters")}
          className="mt-2 flex min-w-0 flex-col border-rule border-t pt-3"
        >
          <span className="label px-2.5 pb-2 text-mute">{t("demo.film.chapters")}</span>
          {/* twelve chapters in columns from a tablet's width, read down each column in order */}
          <ol className="grid sm:grid-flow-col sm:grid-cols-2 sm:grid-rows-6 lg:grid-cols-3 lg:grid-rows-4">
            {DEMO_FILM.chapters.map((c) => {
              const on = c === playing
              return (
                <li key={c.at}>
                  <Link
                    href={at(c.at)}
                    scroll={false}
                    replace
                    aria-current={on ? "true" : undefined}
                    className={cn(
                      "flex items-baseline gap-3 rounded-lg px-2.5 py-2 text-[15px] leading-snug transition-colors",
                      on ? "bg-wash text-ink" : "text-ink/75 hover:bg-wash/60 hover:text-ink",
                    )}
                  >
                    <span className="digits inline-flex w-11 shrink-0 items-center gap-1 text-[12px] text-live">
                      {on ? <Play className="size-3 fill-current" aria-hidden /> : null}
                      {clock(c.at)}
                    </span>
                    <span className="text-pretty">{t(`demo.film.ch.${c.key}` as MessageKey)}</span>
                  </Link>
                </li>
              )
            })}
          </ol>
        </nav>
      </section>

      <h2 className="label mt-12 mb-3 text-mute">{t("demo.try.label")}</h2>
      <ul className="grid gap-4 md:grid-cols-2">
        {tries.map((x, i) => (
          <li key={x.key}>
            <a
              href={x.href}
              className="group flex h-full flex-col gap-5 rounded-xl border border-rule bg-card p-2.5 pb-6 transition-colors hover:border-ink/30 sm:pb-7"
            >
              {/* every try's art on the same wash panel, so four different marks read as one set */}
              <div className="relative grid h-[152px] place-items-center overflow-hidden rounded-lg bg-wash">
                {x.art}
                <span className="absolute top-3 left-4 font-mono text-[12px] text-mute">
                  {String(i + 1).padStart(2, "0")}
                </span>
              </div>
              <div className="flex flex-1 flex-col gap-1.5 px-3.5 sm:px-4.5">
                <h3 className="font-display text-section-title">
                  {t(`demo.${x.key}.title` as MessageKey)}
                </h3>
                <p className="text-body-md text-pretty text-mute">
                  {t(`demo.${x.key}.body` as MessageKey)}
                </p>
              </div>
              <span className="mx-3.5 inline-flex h-11 w-fit items-center sm:mx-4.5 gap-2 rounded-full bg-ink px-5 text-[15px] font-semibold text-on-ink transition-transform group-active:translate-y-px">
                {t(`demo.${x.key}.cta` as MessageKey)}
                <ArrowRight className="size-4" aria-hidden />
              </span>
            </a>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-center text-body-md text-mute">
        {(() => {
          const [before, after] = t("demo.more", { status: "\u0000" }).split("\u0000")
          return (
            <>
              {before}
              <a href="/status" className="font-semibold text-ink underline underline-offset-4">
                {t("nav.status")}
              </a>
              {after}
            </>
          )
        })()}
      </p>

      <section className="mt-14">
        <h2 className="font-display text-section-title">{t("demo.proof.title")}</h2>
        <p className="mt-1.5 text-body-md text-pretty text-mute">
          {t("demo.proof.lead", { date: recorded })}
        </p>
        <ol className="mt-5 flex flex-col rounded-xl border border-rule bg-card px-2.5">
          {DEMO_FILM.proof.map((p) => {
            const Icon = PROOF_ICON[p.key]
            const refused = p.key === "refused"
            return (
              <li
                key={p.tx}
                className="flex items-start gap-3.5 border-rule border-b px-2 py-4 last:border-b-0 sm:items-center sm:px-3"
              >
                <span
                  className={cn(
                    "mt-0.5 grid size-7 shrink-0 place-items-center rounded-full sm:mt-0",
                    refused ? "bg-wash text-ink" : "bg-ink text-on-ink",
                  )}
                >
                  <Icon className="size-3.5" aria-hidden />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                  <span className="text-[15px] leading-snug font-medium text-pretty">
                    {t(`demo.proof.${p.key}` as MessageKey)}
                  </span>
                  <a
                    href={`${AEVUM_EXPLORER_URL}/tx/${p.tx}`}
                    target="_blank"
                    rel="noopener"
                    className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[12px] text-mute underline-offset-4 hover:text-ink hover:underline"
                  >
                    <span className="max-sm:sr-only">{t("guide.show.onAevum")}</span>
                    <span className="digits">
                      {p.tx.slice(0, 8)}…{p.tx.slice(-4)}
                    </span>
                    <ArrowUpRight className="size-3.5" aria-hidden />
                    <span className="sr-only">{t("nav.newTab")}</span>
                  </a>
                </span>
              </li>
            )
          })}
        </ol>
      </section>
    </SitePage>
  )
}
