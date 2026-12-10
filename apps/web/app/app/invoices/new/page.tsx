import { InvoiceId } from "@uchi/api"
import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { NewInvoice } from "@/components/app/invoices/new-invoice"

export function generateMetadata(): Metadata {
  return { title: t("invoice.new.title") }
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ draft?: string }>
}) {
  const { draft } = await searchParams
  const id = InvoiceId.safeParse(draft).success ? (draft as string) : null
  return <NewInvoice key={id ?? "new"} draftId={id} />
}
