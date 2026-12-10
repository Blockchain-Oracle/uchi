import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { AutopayPage } from "@/components/app/autopay/autopay-page"

export function generateMetadata(): Metadata {
  return { title: t("app.nav.autopay") }
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; bill?: string }>
}) {
  const { tab, bill } = await searchParams
  return <AutopayPage tab={tab === "auto" ? "auto" : "ai"} startBill={bill ?? null} />
}
