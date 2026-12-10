import { InvoiceId } from "@uchi/api"
import { HOSTS } from "@uchi/config"
import { t } from "@uchi/i18n"
import { checkPrintToken, viewInvoice } from "@uchi/services"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { InvoicePaper } from "@/components/app/invoices/paper"
import { PrintReady } from "@/components/print/ready"
import { db } from "@/lib/server/db"

export function generateMetadata(): Metadata {
  return { title: t("i.title"), robots: { index: false, follow: false } }
}
export const dynamic = "force-dynamic"

type Props = {
  params: Promise<{ id: string }>
  searchParams: Promise<{ t?: string; size?: string }>
}

/**
 * The invoice as Gotenberg prints it (D-S06b-10): the very paper `/i` shows, on white, sized by `@page`. Opens only
 * with a 2-minute token for this invoice.
 */
export default async function PrintInvoice({ params, searchParams }: Props) {
  const { id } = await params
  const { t: token, size } = await searchParams
  if (!InvoiceId.safeParse(id).success || !checkPrintToken(token, `invoice:${id}`)) notFound()
  const inv = await viewInvoice(db(), id, { viewer: null, device: null }, Date.now(), false)
  if (!inv?.paper) notFound()
  const state = inv.signature === "invalid" ? "broken" : inv.state
  return (
    <main className="mx-auto w-full max-w-[720px] bg-white p-0">
      <style>{`@page { size: ${size === "letter" ? "letter" : "A4"}; margin: 14mm 12mm; } html, body { background: #fff !important; }`}</style>
      <InvoicePaper paper={inv.paper} state={state} paid={inv.paid} className="print-paper" />
      <p className="mt-4 text-center text-[11px] text-mute">
        {t("print.invoice.foot", { link: `${HOSTS.app}/i/${id}` })}
      </p>
      <PrintReady />
    </main>
  )
}
