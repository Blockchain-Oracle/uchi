import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { Soon } from "@/components/app/pages/soon"

export const metadata: Metadata = { title: t("app.nav.card") }

export default function Page() {
  return <Soon place="card" />
}
