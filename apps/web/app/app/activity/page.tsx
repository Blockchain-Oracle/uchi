import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { ActivityPage } from "@/components/app/activity/activity-page"

export const metadata: Metadata = { title: t("activity.title") }

export default function Page() {
  return <ActivityPage />
}
