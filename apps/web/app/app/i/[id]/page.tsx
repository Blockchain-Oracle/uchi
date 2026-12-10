import { InvoiceId } from "@uchi/api"
import { formatUsd } from "@uchi/core"
import { t } from "@uchi/i18n"
import { viewInvoice } from "@uchi/services"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { cache } from "react"
import { PayInvoice } from "@/components/app/invoices/pay-invoice"
import { db } from "@/lib/server/db"
import { actor } from "@/lib/server/session"

type Props = { params: Promise<{ id: string }> }

const load = cache(async (id: string) =>
  InvoiceId.safeParse(id).success ? viewInvoice(db(), id, await actor()) : null,
)

/** The preview a chat app shows: who sent it, the amount and the number; never the client's name. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const inv = await load((await params).id)
  if (!inv?.paper) return { title: t("i.title"), robots: { index: false, follow: false } }
  const title = t("i.meta", {
    name: inv.sender.name,
    usd: formatUsd(BigInt(inv.amount)),
    number: inv.paper.number ?? "",
  })
  const description = t("i.meta.description", { first: inv.sender.first })
  return {
    title,
    description,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
    openGraph: { title, description },
  }
}

/** An invoice (`/i/<id>`): anyone with the link reads it, checked on Aevum, and pays it. */
export default async function InvoicePage({ params }: Props) {
  const inv = await load((await params).id)
  if (!inv) notFound()
  return <PayInvoice initial={inv} />
}
