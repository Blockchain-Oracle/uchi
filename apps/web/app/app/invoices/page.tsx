import { INVOICE_TABS, type InvoicesTab } from "@uchi/api"
import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { InvoicesPage } from "@/components/app/invoices/invoices-page"

export function generateMetadata(): Metadata {
  return { title: t("invoices.title") }
}

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams
  const initial = INVOICE_TABS.includes(tab as InvoicesTab) ? (tab as InvoicesTab) : "all"
  return <InvoicesPage key={initial} tab={initial} />
}
