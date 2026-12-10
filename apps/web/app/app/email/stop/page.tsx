import { t } from "@uchi/i18n"
import { peekStop } from "@uchi/services"
import type { Metadata } from "next"
import { EmailAction } from "@/components/app/email-confirm"
import { db } from "@/lib/server/db"

export function generateMetadata(): Metadata {
  return {
    title: t("email.foot.stop"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  }
}

/** The stop link at the foot of every email: who it stops, then one button. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ a?: string; s?: string }>
}) {
  const { a = "", s = "" } = await searchParams
  const found = a && s ? await peekStop(db(), a, s) : null
  return (
    <EmailAction
      what="stop"
      secret={a}
      sig={s}
      address={found?.address ?? null}
      already={found?.stopped ?? false}
    />
  )
}
