import { t } from "@uchi/i18n"
import { viewTap } from "@uchi/services"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { cache } from "react"
import { TapPage } from "@/components/app/links/tap-page"
import { billerName } from "@/components/ui/biller"
import { db } from "@/lib/server/db"
import { actor } from "@/lib/server/session"

type Props = { params: Promise<{ id: string }> }

const STICKER_ID = /^[A-Za-z0-9_-]{8,32}$/

const load = cache(async (id: string) =>
  STICKER_ID.test(id) ? viewTap(db(), id, await actor()) : null,
)

/** What a chat app shows for a sticker's address: the biller and who made it; never the name or the number. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const tap = await load((await params).id)
  if (!tap) return { title: t("t.title"), robots: { index: false, follow: false } }
  const title = tap.bill ? t("t.meta", { biller: billerName(tap.bill.serviceId) }) : t("t.title")
  const description = t("t.meta.description", { maker: tap.madeBy })
  return {
    title,
    description,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
    openGraph: { title, description },
  }
}

/** A tap sticker (`/t/<id>`): the bill it points to, checked now, before any signature. */
export default async function TapStickerPage({ params }: Props) {
  const tap = await load((await params).id)
  if (!tap) notFound()
  return <TapPage initial={tap} />
}
