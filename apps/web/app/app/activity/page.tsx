import { ACTIVITY_TABS, type ActivityTab } from "@uchi/api"
import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { ActivityPage } from "@/components/app/activity/activity-page"

export function generateMetadata(): Metadata {
  return { title: t("activity.title") }
}

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams
  const initial = ACTIVITY_TABS.includes(tab as ActivityTab) ? (tab as ActivityTab) : "all"
  // keyed by the tab: a link to another tab (a notice's "Received") opens on it even from this page
  return <ActivityPage key={initial} tab={initial} />
}
