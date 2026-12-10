import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { PurchasePage } from "@/components/app/card/purchase-page"

export function generateMetadata(): Metadata {
  return { title: t("purchase.title") }
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <PurchasePage id={id} />
}
