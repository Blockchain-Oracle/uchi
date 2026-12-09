import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { Soon } from "@/components/app/pages/soon"

export const metadata: Metadata = { title: t("app.nav.settings") }

export default function Page() {
  return <Soon place="settings" />
}
