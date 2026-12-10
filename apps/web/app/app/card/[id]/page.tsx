import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { CardPage } from "@/components/app/card/card-page"

export function generateMetadata(): Metadata {
  return { title: t("app.nav.card") }
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <CardPage id={id} />
}
