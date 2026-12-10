import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { LegalBody } from "@/components/site/legal"
import { SitePage } from "@/components/site/site-page"

export function generateMetadata(): Metadata {
  return { title: t("terms.meta"), description: t("terms.lead") }
}

/** Terms in plain words (acceptance/S07.md D-S07-9). */
export default function Terms() {
  return (
    <SitePage title={t("terms.title")} lead={t("terms.lead")} width="max-w-[728px]">
      <LegalBody
        sections={[
          { title: "terms.what.title", body: t("terms.what.body") },
          { title: "terms.account.title", body: t("terms.account.body") },
          { title: "terms.pay.title", body: t("terms.pay.body") },
          { title: "terms.card.title", body: t("terms.card.body") },
          { title: "terms.invoice.title", body: t("terms.invoice.body") },
          { title: "terms.ai.title", body: t("terms.ai.body") },
          { title: "terms.asis.title", body: t("terms.asis.body") },
        ]}
        contact="terms.contact"
      />
    </SitePage>
  )
}
