import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { AutopayPage } from "@/components/app/autopay/autopay-page"

export const metadata: Metadata = { title: t("app.nav.autopay") }

export default function Page() {
  return <AutopayPage />
}
