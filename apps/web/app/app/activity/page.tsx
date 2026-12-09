import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { Activity } from "@/components/app/pages/lists"

export const metadata: Metadata = { title: t("activity.title") }

export default function Page() {
  return <Activity />
}
