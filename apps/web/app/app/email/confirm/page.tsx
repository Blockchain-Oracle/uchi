import { t } from "@uchi/i18n"
import { peekConfirm } from "@uchi/services"
import type { Metadata } from "next"
import { EmailAction } from "@/components/app/email-confirm"
import { db } from "@/lib/server/db"

export function generateMetadata(): Metadata {
  return {
    title: t("email.confirm.title"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  }
}

/** Where a confirmation email's link lands: the address, then one button (nothing happens on opening). */
export default async function Page({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const secret = (await searchParams).t ?? ""
  const found = secret ? await peekConfirm(db(), secret) : null
  return (
    <EmailAction
      what="confirm"
      secret={secret}
      address={found?.address ?? null}
      already={found?.confirmed ?? false}
    />
  )
}
