import { t } from "@uchi/i18n"
import { statusSnapshot } from "@uchi/services"
import type { Metadata } from "next"
import { StatusBody } from "@/components/site/status-body"
import { PageTitle } from "@/components/ui/panel"
import { db } from "@/lib/server/db"

export function generateMetadata(): Metadata {
  return { title: t("health.meta") }
}
export const dynamic = "force-dynamic"

/** `/status` inside the app (where Pay's "paused" points): the same page in the app's shell. */
export default async function Status() {
  const s = await statusSnapshot(db())
  return (
    <div className="flex flex-col gap-5" data-wide>
      <PageTitle title={t("health.title")} line={t("health.lead")} />
      <StatusBody s={s} now={Date.now()} />
    </div>
  )
}
