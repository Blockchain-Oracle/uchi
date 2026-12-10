import { t } from "@uchi/i18n"
import { loadPayment, publicPayment } from "@uchi/services"
import { billerName } from "@/components/ui/biller"
import { billAmount, usd } from "@/lib/app/format"
import { db } from "@/lib/server/db"
import { OG_SIZE, shareImage, type Tone } from "@/lib/server/og"

export const alt = t("og.r.alt")
export const size = OG_SIZE
export const contentType = "image/png"

const TONE: Partial<Record<string, Tone>> = {
  delivered: "delivered",
  delivered_after_refund: "delivered",
  refunding: "refund",
  refunded: "refund",
  reclaimed: "refund",
}

/** What a receipt unfurls into: the bill, its amount and where it stands; never a name, a number or a token. */
export default async function ReceiptImage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const row = await loadPayment(db(), { slug }).catch(() => null)
  if (!row || row.p.status === "signing" || row.p.status === "not_funded")
    return shareImage({
      chip: null,
      amount: t("receipt.title"),
      line: "",
      serviceId: null,
      foot: t("og.foot"),
    })
  const p = publicPayment(row.p, row.q)
  const tone = TONE[p.status] ?? "wash"
  return shareImage({
    chip: { label: t(`status.${p.status}`), tone },
    amount: billAmount(p.kobo, p.serviceId),
    line: t("og.r.line", { biller: billerName(p.serviceId), usd: usd(p.usd) }),
    serviceId: p.serviceId,
    foot:
      tone === "delivered"
        ? t("og.r.foot.delivered")
        : tone === "refund"
          ? t("og.r.foot.back")
          : t("og.foot"),
  })
}
