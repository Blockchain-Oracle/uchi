import { t } from "@uchi/i18n"
import { Repeat, Settings } from "lucide-react"
import { CardFace } from "@/components/app/card-teaser"
import { SoonChip } from "@/components/ui/panel"
import { SoonCta } from "./soon-cta"

type Place = "card" | "autopay" | "settings"

/** A place that's coming: what it will do in one line, and the one thing to do meanwhile. Never a dead button. */
export function Soon({ place }: { place: Place }) {
  const words = (
    <>
      <SoonChip label={t("home.card.soon")} />
      <h1 className="mt-4 font-display text-page-title text-balance">
        {t("soon.title", { place: t(`app.nav.${place}`) })}
      </h1>
      <p className="mt-2 max-w-md text-body-md text-mute text-pretty">{t(`soon.${place}`)}</p>
      <div className="mt-6">
        <SoonCta />
      </div>
    </>
  )

  if (place === "card")
    return (
      <div
        data-wide
        className="grid w-full gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-5"
      >
        <section className="flex flex-col justify-center rounded-xl border border-rule bg-card p-6 sm:p-8 lg:p-10">
          {words}
        </section>
        <div className="relative order-first grid min-h-[260px] place-items-center overflow-hidden rounded-xl bg-ink p-8 sm:min-h-[360px] lg:order-none">
          <span className="glow" />
          <span aria-hidden className="dot-grid absolute inset-0 opacity-40" />
          <div className="relative w-full max-w-[360px] -rotate-6 transition-transform duration-500 hover:rotate-0 motion-reduce:transition-none">
            <CardFace className="shadow-pop ring-1 ring-white/10" />
          </div>
        </div>
      </div>
    )

  const Icon = place === "autopay" ? Repeat : Settings
  return (
    <section className="flex flex-col rounded-xl border border-rule bg-card p-6 sm:p-8">
      <span className="mb-6 grid size-14 place-items-center rounded-full bg-ink text-on-ink">
        <Icon className="size-6" aria-hidden />
      </span>
      {words}
    </section>
  )
}
