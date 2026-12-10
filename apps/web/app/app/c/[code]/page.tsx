import { t } from "@uchi/i18n"
import { openShare } from "@uchi/services"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { cache } from "react"
import { SharedCard } from "@/components/app/card/shared-card"
import { db } from "@/lib/server/db"
import { currentDevice } from "@/lib/server/session"

type Props = { params: Promise<{ code: string }> }

const load = cache(async (code: string) => openShare(db(), code, await currentDevice()))

/** A chat app's preview of the link: who shared it; never the card, its number or its limit. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const share = await load((await params).code)
  const title = share ? t("holder.from", { sharer: share.sharerName }) : t("c.title")
  const description = t("c.meta.description")
  return {
    title,
    description,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
    openGraph: { title, description },
  }
}

/**
 * A card shared with someone at home (`/c/<code>`; acceptance/S04.md D-S04-12). Opening it binds nothing: the first
 * phone to tap Keep this card holds it.
 */
export default async function SharedCardPage({ params }: Props) {
  const { code } = await params
  const share = await load(code)
  if (!share) notFound()
  return <SharedCard code={code} initial={share} />
}
