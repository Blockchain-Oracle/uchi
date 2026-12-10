import { APP_ORIGIN, hostRole } from "@uchi/config"
import { t } from "@uchi/i18n"
import { loadPayment, publicPayment } from "@uchi/services"
import type { Metadata } from "next"
import { headers } from "next/headers"
import Link from "next/link"
import { notFound } from "next/navigation"
import { cache } from "react"
import { ReceiptView } from "@/components/receipt/receipt-view"
import { UchiMark, Wordmark } from "@/components/uchi-mark"
import { billerName } from "@/components/ui/biller"
import { billAmount } from "@/lib/app/format"
import { db } from "@/lib/server/db"

type Props = { params: Promise<{ slug: string }> }

const load = cache(async (slug: string) => {
  const row = await loadPayment(db(), { slug })
  if (!row || row.p.status === "signing" || row.p.status === "not_funded") return null
  return publicPayment(row.p, row.q, row.signed)
})

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const p = await load((await params).slug)
  if (!p) return { title: t("receipt.notFound"), robots: { index: false } }
  const title = `${billerName(p.serviceId)} · ${billAmount(p.kobo, p.serviceId)} · ${t(`status.${p.status}`)}`
  return {
    title,
    description: t("receipt.footer"),
    robots: { index: false },
    openGraph: { title, description: t("receipt.footer") },
  }
}

export default async function Receipt({ params }: Props) {
  const p = await load((await params).slug)
  if (!p) notFound()
  const host = (await headers()).get("host")
  const role = hostRole(host)
  // the payer's own page is on the app: the app host in production, /app on this origin elsewhere
  const appBase =
    role === "app" ? "" : role === "site" && host?.endsWith("uchipay.xyz") ? APP_ORIGIN : "/app"
  return (
    <div className="min-h-dvh bg-paper">
      <header className="mx-auto flex max-w-[640px] items-center justify-between px-4 pt-6 pb-4 print:hidden">
        <Link href="/" aria-label={t("brand.name")} className="flex items-center gap-2.5">
          <UchiMark className="size-9" />
          <Wordmark />
        </Link>
      </header>
      <main className="mx-auto max-w-[640px] px-4 pb-16">
        <h1 className="sr-only">{t("receipt.title")}</h1>
        <ReceiptView initial={p} appBase={appBase} />
        <p className="mt-10 text-center text-body-sm text-mute print:hidden">
          {t("receipt.footer")}
        </p>
      </main>
    </div>
  )
}
