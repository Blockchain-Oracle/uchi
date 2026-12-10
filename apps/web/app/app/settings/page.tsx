import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { SettingsPage } from "@/components/app/pages/settings"

export const metadata: Metadata = { title: t("app.nav.settings") }

export default function Page() {
  return <SettingsPage />
}
