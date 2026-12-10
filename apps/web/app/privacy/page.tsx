import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { LegalBody } from "@/components/site/legal"
import { SitePage } from "@/components/site/site-page"

export function generateMetadata(): Metadata {
  return { title: t("privacy.meta"), description: t("privacy.lead") }
}

const KEEP = [
  "privacy.keep.1",
  "privacy.keep.2",
  "privacy.keep.3",
  "privacy.keep.4",
  "privacy.keep.5",
] as const

/** What we keep and never keep, in plain words (acceptance/S07.md D-S07-9). */
export default function Privacy() {
  return (
    <SitePage title={t("privacy.title")} lead={t("privacy.lead")} width="max-w-[728px]">
      <LegalBody
        sections={[
          {
            title: "privacy.keep.title",
            body: (
              <ul className="flex list-disc flex-col gap-2 pl-5">
                {KEEP.map((k) => (
                  <li key={k}>{t(k)}</li>
                ))}
              </ul>
            ),
          },
          { title: "privacy.never.title", body: t("privacy.never.body") },
          { title: "privacy.chain.title", body: t("privacy.chain.body") },
          { title: "privacy.others.title", body: t("privacy.others.body") },
          { title: "privacy.choices.title", body: t("privacy.choices.body") },
        ]}
        contact="privacy.contact"
      />
    </SitePage>
  )
}
