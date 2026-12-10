import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { SettingsPage, type SettingsTab } from "@/components/app/pages/settings"

export const metadata: Metadata = { title: t("app.nav.settings") }

const TABS: SettingsTab[] = ["account", "devices", "notifications", "data"]

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams
  return <SettingsPage tab={TABS.includes(tab as SettingsTab) ? (tab as SettingsTab) : "account"} />
}
