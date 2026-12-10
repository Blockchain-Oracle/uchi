import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { CardsPage } from "@/components/app/card/cards-page"

export function generateMetadata(): Metadata {
  return { title: t("app.nav.card") }
}

export default function Page() {
  return <CardsPage />
}
