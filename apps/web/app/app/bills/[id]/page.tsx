import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { SavedBillPage } from "@/components/app/bills/saved-bill-page"

export function generateMetadata(): Metadata {
  return { title: t("bills.title") }
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <SavedBillPage id={id} />
}
