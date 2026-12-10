import { SUPPORT_EMAIL } from "@uchi/config"
import { localeTag, type MessageKey, t } from "@uchi/i18n"
import type { ReactNode } from "react"

/** The date the legal pages last changed, shown under the title. */
export const LEGAL_UPDATED = "2026-12-10"

/** A legal page's column (DESIGN.md § S07 pages): 680 px of paper, plain heads, the test-network note first. */
export function LegalBody({
  sections,
  contact,
}: {
  sections: { title: MessageKey; body: ReactNode }[]
  contact: MessageKey
}) {
  // the address is a link inside the sentence, wherever the language puts it
  const [before, after] = t(contact, { email: "\u0000" }).split("\u0000")
  return (
    <article className="flex flex-col gap-8">
      <p className="font-mono text-[12px] text-mute">
        {t("legal.updated", {
          date: new Intl.DateTimeFormat(localeTag(), { dateStyle: "long", timeZone: "UTC" }).format(
            new Date(LEGAL_UPDATED),
          ),
        })}
      </p>
      <p className="rounded-xl bg-wash p-4 text-body-md text-pretty">{t("legal.test")}</p>
      {sections.map((s) => (
        <section key={s.title} className="flex flex-col gap-2">
          <h2 className="font-display text-section-title">{t(s.title)}</h2>
          <div className="text-[17px] leading-7 text-pretty text-body">{s.body}</div>
        </section>
      ))}
      <p className="text-[17px] leading-7">
        {before}
        <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold underline underline-offset-4">
          {SUPPORT_EMAIL}
        </a>
        {after}
      </p>
    </article>
  )
}
