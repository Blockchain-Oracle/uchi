import { LinkId } from "@uchi/api"
import { t } from "@uchi/i18n"
import { viewLink } from "@uchi/services"
import { billerName } from "@/components/ui/biller"
import { billAmount } from "@/lib/app/format"
import { db } from "@/lib/server/db"
import { OG_SIZE, shareImage, type Tone } from "@/lib/server/og"

export const alt = t("og.p.alt")
export const size = OG_SIZE
export const contentType = "image/png"

const TONE: Record<string, Tone> = {
  open: "ink",
  refunded: "ink",
  being_paid: "wash",
  paid: "delivered",
  expired: "wash",
  cancelled: "wash",
  replaced: "wash",
}

/** What a pay link unfurls into in a chat: the amount, the biller, who asks and whether it's still open. */
export default async function PayLinkImage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const link = LinkId.safeParse(id).success
    ? await viewLink(db(), id, { viewer: null, device: null }).catch(() => null)
    : null
  if (!link)
    return shareImage({
      chip: null,
      amount: t("p.title"),
      line: "",
      serviceId: null,
      foot: t("og.foot"),
    })
  return shareImage({
    chip: { label: t(`og.p.${link.state}`), tone: TONE[link.state] ?? "wash" },
    amount: billAmount(link.bill.kobo, link.bill.serviceId),
    line: t("og.p.line", { biller: billerName(link.bill.serviceId), asker: link.askedBy }),
    serviceId: link.bill.serviceId,
    foot: t("og.foot"),
  })
}
