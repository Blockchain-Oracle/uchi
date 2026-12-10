import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { AllowancePage } from "@/components/app/autopay/allowance-page"

export const metadata: Metadata = { title: t("allowance.meta") }

export default async function Page({ params }: { params: Promise<{ grantId: string }> }) {
  const { grantId } = await params
  return <AllowancePage grantId={grantId} />
}
