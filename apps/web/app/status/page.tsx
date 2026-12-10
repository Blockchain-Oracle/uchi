import { t } from "@uchi/i18n"
import { statusSnapshot } from "@uchi/services"
import type { Metadata } from "next"
import { SitePage } from "@/components/site/site-page"
import { StatusBody } from "@/components/site/status-body"
import { db } from "@/lib/server/db"

export function generateMetadata(): Metadata {
  return { title: t("health.meta"), description: t("health.lead") }
}
// read on every request from a 30 s snapshot kept per process (`statusSnapshot`)
export const dynamic = "force-dynamic"

/** `/status` on the site (acceptance/S07.md D-S07-6): public, no sign-in, nothing private. */
export default async function Status() {
  const s = await statusSnapshot(db())
  return (
    <SitePage title={t("health.title")} lead={t("health.lead")}>
      <StatusBody s={s} now={Date.now()} />
    </SitePage>
  )
}
