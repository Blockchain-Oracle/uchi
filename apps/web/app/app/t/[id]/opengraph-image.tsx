import { t } from "@uchi/i18n"
import { viewTap } from "@uchi/services"
import { billerName } from "@/components/ui/biller"
import { billAmount } from "@/lib/app/format"
import { db } from "@/lib/server/db"
import { OG_SIZE, shareImage, type Tone } from "@/lib/server/og"

export const alt = t("og.t.alt")
export const size = OG_SIZE
export const contentType = "image/png"

const TONE: Record<string, Tone> = {
  active: "ink",
  revoked: "wash",
  orphaned: "wash",
  name_changed: "wash",
}

/** What a sticker's address unfurls into: the biller, its amount if it has one, who made it; never a name or number. */
export default async function TapImage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const tap = /^[A-Za-z0-9_-]{8,32}$/.test(id)
    ? await viewTap(db(), id, { viewer: null, device: null }).catch(() => null)
    : null
  if (!tap?.bill)
    return shareImage({
      chip: tap ? { label: t(`og.t.${tap.state}`), tone: "wash" } : null,
      amount: t("t.title"),
      line: "",
      serviceId: null,
      foot: t("og.foot"),
    })
  return shareImage({
    chip: { label: t(`og.t.${tap.state}`), tone: TONE[tap.state] ?? "wash" },
    amount: tap.presetKobo
      ? billAmount(tap.presetKobo, tap.bill.serviceId)
      : billerName(tap.bill.serviceId),
    line: t("og.t.line", { biller: billerName(tap.bill.serviceId), maker: tap.madeBy }),
    serviceId: tap.bill.serviceId,
    foot: t("og.foot"),
  })
}
