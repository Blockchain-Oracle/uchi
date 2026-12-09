import { BILL_KINDS, type BillKind, type HostRole, hostRole } from "@uchi/config"
import { type MessageKey, t } from "@uchi/i18n"
import { headers } from "next/headers"

/** Each host shows its own lines; `www` reads as the site. */
const LINES: Record<HostRole, { title: MessageKey; muted: MessageKey; body: MessageKey }> = {
  site: {
    title: "holding.site.title",
    muted: "holding.site.titleMuted",
    body: "holding.site.body",
  },
  www: { title: "holding.site.title", muted: "holding.site.titleMuted", body: "holding.site.body" },
  app: { title: "holding.app.title", muted: "holding.app.titleMuted", body: "holding.app.body" },
  mcp: { title: "holding.mcp.title", muted: "holding.mcp.titleMuted", body: "holding.mcp.body" },
  docs: {
    title: "holding.docs.title",
    muted: "holding.docs.titleMuted",
    body: "holding.docs.body",
  },
}

/** One field colour per bill kind (design/DESIGN.md § Bill kinds). */
const KIND_FIELD: Record<BillKind, string> = {
  electricity: "bg-cobalt text-white",
  airtime: "bg-red text-white",
  data: "bg-lilac text-ink",
  tv: "bg-pink text-ink",
  exam: "bg-night text-lime",
}

export default async function HoldingPage() {
  const lines = LINES[hostRole((await headers()).get("host"))]

  return (
    <div className="mx-auto flex min-h-dvh max-w-[1440px] flex-col px-6 md:px-10">
      <header className="flex items-center justify-between py-6">
        <span className="flex items-baseline text-[22px] font-medium tracking-[-0.04em]">
          uchi
          <span
            aria-hidden
            className="pop ml-[2px] inline-block size-[7px] rounded-full bg-cobalt"
          />
        </span>
        <span className="label text-muted">{t("brand.network")}</span>
      </header>

      <main className="grid flex-1 items-end gap-10 pt-16 pb-10 lg:grid-cols-[1.35fr_1fr] lg:gap-16">
        <section>
          <p className="label rise text-cobalt">{t("holding.label")}</p>
          <h1 className="display mt-6">
            <span className="rise block">{t(lines.title)}</span>
            <span className="rise block text-muted [animation-delay:250ms]">{t(lines.muted)}</span>
          </h1>
          <p className="rise mt-8 max-w-[40ch] text-[17px] text-muted [animation-delay:500ms]">
            {t(lines.body)}
          </p>
        </section>

        <aside
          className="rise rounded-tile bg-night p-6 text-white shadow-paper [animation-delay:700ms] md:p-8"
          aria-label={t("holding.meter.note")}
        >
          <div className="flex items-center justify-between gap-4">
            <span className="label text-on-dark-50">{t("holding.meter.label")}</span>
            <span className="label text-on-dark-72 normal-case">{t("holding.meter.units")}</span>
          </div>
          <p className="mt-10 font-dot text-[18px] leading-tight whitespace-nowrap sm:text-[28px] sm:tracking-[0.02em]">
            {t("holding.meter.token")}
          </p>
          <div className="mt-10 flex items-center justify-between gap-4 border-t border-on-dark-16 pt-5">
            <span className="flex items-center gap-2 text-[15px] font-medium text-lime">
              <span aria-hidden className="size-2 rounded-full bg-lime" />
              {t("holding.meter.status")}
            </span>
            <span className="text-[13px] text-on-dark-50">{t("holding.meter.note")}</span>
          </div>
        </aside>
      </main>

      <ul className="grid grid-cols-2 gap-3 pb-6 sm:grid-cols-5">
        {BILL_KINDS.map((kind, i) => (
          <li
            key={kind}
            className={`rise flex h-24 items-end rounded-tile p-5 text-[17px] font-medium tracking-[-0.02em] md:h-32 ${KIND_FIELD[kind]} ${i === 4 ? "col-span-2 sm:col-span-1" : ""}`}
            style={{ animationDelay: `${900 + i * 50}ms` }}
          >
            {t(`holding.kind.${kind}`)}
          </li>
        ))}
      </ul>

      <footer className="flex items-center justify-between border-t border-line py-6 text-[13px] text-muted">
        <span>{t("holding.footer")}</span>
        <span className="label">uchipay.xyz</span>
      </footer>
    </div>
  )
}
