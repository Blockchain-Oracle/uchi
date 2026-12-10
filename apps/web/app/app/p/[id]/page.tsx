import { LinkId } from "@uchi/api"
import { t } from "@uchi/i18n"
import { viewLink } from "@uchi/services"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { cache } from "react"
import { PayLink } from "@/components/app/links/pay-link"
import { billerName } from "@/components/ui/biller"
import { billAmount } from "@/lib/app/format"
import { db } from "@/lib/server/db"
import { actor } from "@/lib/server/session"

type Props = { params: Promise<{ id: string }> }

const load = cache(async (id: string) =>
  LinkId.safeParse(id).success ? viewLink(db(), id, await actor()) : null,
)

/** The preview a chat app shows: the biller and the amount, who asks; never the name or the number. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const link = await load((await params).id)
  if (!link) return { title: t("p.title"), robots: { index: false, follow: false } }
  const title = t("p.meta", {
    biller: billerName(link.bill.serviceId),
    naira: billAmount(link.bill.kobo, link.bill.serviceId),
  })
  const description = t("p.meta.description", { asker: link.askedBy })
  return {
    title,
    description,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
    openGraph: { title, description },
  }
}

/** A pay link (`/p/<id>`): anyone with it may pay; the asker manages it here too. */
export default async function PayLinkPage({ params }: Props) {
  const link = await load((await params).id)
  if (!link) notFound()
  return <PayLink initial={link} />
}
