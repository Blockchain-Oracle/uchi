import { InvoiceId } from "@uchi/api"
import { AEVUM_CHAIN_ID, APP_ORIGIN, HOSTS } from "@uchi/config"
import { t } from "@uchi/i18n"
import { checkPrintToken, viewInvoice } from "@uchi/services"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { InvoicePaper } from "@/components/app/invoices/paper"
import { PrintReady } from "@/components/print/ready"
import { QR } from "@/components/ui/qr"
import { usd } from "@/lib/app/format"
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
 * with a 2-minute token for this invoice. While it can be paid, the paper says how (Abu, 10 Dec: "How do I pay?"): a
 * QR to its checkout, the link, and its own address on Aevum for a plain transfer from any wallet or exchange.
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
      <InvoicePaper paper={inv.paper} state={state} paid={inv.paid} print className="print-paper" />
      {inv.transfer && state !== "broken" ? (
        <section className="print-paper mt-4 flex items-start gap-6 rounded-[24px] border border-rule p-6 break-inside-avoid">
          <QR
            value={`${APP_ORIGIN}/i/${id}`}
            size={132}
            label={t("print.howTo.qr")}
            className="shrink-0"
          />
          <div className="min-w-0 flex-1">
            <p className="font-display text-[20px] font-semibold tracking-[-0.03em]">
              {t("print.howTo.title")}
            </p>
            <p className="mt-2 text-[13px] leading-[1.5]">
              {t("print.howTo.link", { link: `${HOSTS.app}/i/${id}` })}
            </p>
            <p className="mt-3 text-[13px] leading-[1.5]">
              {t("print.howTo.transfer", { usd: usd(inv.amount), chain: AEVUM_CHAIN_ID })}
            </p>
            <p className="digits mt-1.5 rounded-xl bg-wash px-3 py-2 text-[12.5px] break-all">
              {inv.transfer.address}
            </p>
            <p className="mt-2 text-[11px] leading-[1.45] text-mute">
              {t("print.howTo.fine", { first: inv.sender.first || inv.sender.name })}
            </p>
          </div>
        </section>
      ) : null}
      <p className="mt-4 text-center text-[11px] text-mute">
        {t("print.invoice.foot", { link: `${HOSTS.app}/i/${id}` })}
      </p>
      <PrintReady />
    </main>
  )
}
