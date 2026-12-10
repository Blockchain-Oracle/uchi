import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { Kinds, TryTestMeter } from "@/components/app/home"
import { PageTitle } from "@/components/ui/panel"

export function generateMetadata(): Metadata {
  return { title: t("home.kinds.title") }
}

/** Pay: the kinds of bill, each with its billers' logos, and the test meter for a first try. */
export default function Pay() {
  return (
    <div data-wide className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      <PageTitle title={t("home.kinds.title")} line={t("home.kinds.line")} />
      <Kinds title={false} />
      <section className="relative flex flex-col items-start gap-5 overflow-hidden rounded-xl bg-ink p-6 text-on-ink md:flex-row md:items-center md:justify-between md:p-7">
        <span className="glow" />
        <div className="relative">
          <p className="label text-on-ink/55">{t("home.try.label")}</p>
          <h2 className="mt-2 font-display text-section-title">{t("home.try.title")}</h2>
          <p className="mt-1 max-w-md text-body-md text-on-ink/70">{t("home.try.body")}</p>
        </div>
        <div className="relative shrink-0">
          <TryTestMeter size="md" onInk />
        </div>
      </section>
    </div>
  )
}
