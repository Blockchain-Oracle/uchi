import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { Bills } from "@/components/app/pages/lists"

export const metadata: Metadata = { title: t("bills.title") }

export default function Page() {
  return <Bills />
}
