import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { AllowancePage } from "@/components/app/autopay/allowance-page"
import { AutoPage } from "@/components/app/autopay/auto-page"

export async function generateMetadata({
  params,
}: {
  params: Promise<{ grantId: string }>
}): Promise<Metadata> {
  const { grantId } = await params
  return { title: grantId.startsWith("at_") ? t("auto.meta") : t("allowance.meta") }
}

/** An AI app's allowance (its grant's id) or an auto top-up (`at_…`): both live under Autopay. */
export default async function Page({ params }: { params: Promise<{ grantId: string }> }) {
  const { grantId } = await params
  return grantId.startsWith("at_") ? <AutoPage id={grantId} /> : <AllowancePage grantId={grantId} />
}
