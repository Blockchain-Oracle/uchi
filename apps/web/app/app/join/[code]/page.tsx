import { t } from "@uchi/i18n"
import { joinLanding } from "@uchi/services"
import type { Metadata } from "next"
import { JoinPage } from "@/components/app/pages/join"
import { db } from "@/lib/server/db"

export function generateMetadata(): Metadata {
  return { title: t("join.meta"), robots: { index: false } }
}

/** The new device's side of Add a device: the link from the other device's QR. */
export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const landing = /^[A-Za-z0-9_-]{43}$/.test(code)
    ? await joinLanding(db(), code).catch(() => null)
    : null
  return <JoinPage code={code} landing={landing?.kind === "open" ? landing : null} />
}
