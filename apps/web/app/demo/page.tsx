import { MCP_ORIGIN } from "@uchi/config"
import { type MessageKey, t } from "@uchi/i18n"
import { ArrowRight, FileSignature } from "lucide-react"
import type { Metadata } from "next"
import type { ReactNode } from "react"
import { CardFace } from "@/components/app/card-teaser"
import { LogoDisc, LogoStack } from "@/components/coin"
import { appBase, SitePage } from "@/components/site/site-page"
import { BILLER_LOGO } from "@/lib/biller-logos"

export function generateMetadata(): Metadata {
  return { title: t("demo.meta"), description: t("demo.lead") }
}

type Try = { key: "meter" | "card" | "invoice" | "ai"; href: string; art: ReactNode }

/** `/demo` (acceptance/S07.md D-S07-10): four real things to try, each opening the app on the test network. */
export default async function Demo() {
  const app = await appBase()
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
                <h2 className="font-display text-section-title">
                  {t(`demo.${x.key}.title` as MessageKey)}
                </h2>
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
    </SitePage>
  )
}
