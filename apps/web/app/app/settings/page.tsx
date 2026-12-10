import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { SettingsPage, type SettingsTab } from "@/components/app/pages/settings"

export function generateMetadata(): Metadata {
  return { title: t("app.nav.settings") }
}

const TABS: SettingsTab[] = ["account", "devices", "notifications", "data"]

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams
  const initial = TABS.includes(tab as SettingsTab) ? (tab as SettingsTab) : "account"
  // keyed by the tab: a link to another tab (a notice's "Review devices") opens on it even from this page
  return <SettingsPage key={initial} tab={initial} />
}
