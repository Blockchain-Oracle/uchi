import { InvoiceId } from "@uchi/api"
import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { InvoicePage } from "@/components/app/invoices/invoice-page"

export function generateMetadata(): Metadata {
  return { title: t("invoices.title") }
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!InvoiceId.safeParse(id).success) notFound()
  return <InvoicePage id={id} />
}
