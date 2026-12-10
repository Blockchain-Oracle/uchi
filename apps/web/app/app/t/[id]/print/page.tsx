import { t } from "@uchi/i18n"
import { viewTap } from "@uchi/services"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { PrintSticker } from "@/components/app/bills/print-sticker"
import { db } from "@/lib/server/db"
import { actor } from "@/lib/server/session"

export function generateMetadata(): Metadata {
  return {
    title: t("sticker.print"),
    robots: { index: false, follow: false },
  }
}

/** The sticker's QR on an A6 card, to print and stick where a phone without NFC can scan it. */
export default async function PrintStickerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const tap = /^[A-Za-z0-9_-]{8,32}$/.test(id) ? await viewTap(db(), id, await actor()) : null
  if (!tap?.bill) notFound()
  return <PrintSticker id={tap.id} bill={tap.bill} />
}
