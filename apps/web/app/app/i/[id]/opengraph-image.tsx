import { InvoiceId } from "@uchi/api"
import { formatUsd } from "@uchi/core"
import { t } from "@uchi/i18n"
import { viewInvoice } from "@uchi/services"
import { paperDate } from "@/components/app/invoices/paper"
import { db } from "@/lib/server/db"
import { OG_SIZE, shareImage, type Tone } from "@/lib/server/og"

export const alt = t("og.i.alt")
export const size = OG_SIZE
export const contentType = "image/png"

const TONE: Record<string, Tone> = {
  open: "ink",
  overdue: "ink",
  paying: "wash",
  paid: "delivered",
  refunded: "refund",
  cancelled: "wash",
}

/**
 * What an invoice unfurls into in a chat (C17): who sent it, its number, the amount and the due date; never the
 * client's name or email. Reading it for the image isn't the client opening it.
 */
export default async function InvoiceImage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const inv = InvoiceId.safeParse(id).success
    ? await viewInvoice(db(), id, { viewer: null, device: null }, Date.now(), false).catch(
        () => null,
      )
    : null
  if (!inv?.paper)
    return shareImage({
      chip: null,
      amount: t("i.title"),
      line: "",
      serviceId: null,
      foot: t("og.foot"),
    })
  const state = inv.signature === "invalid" ? "broken" : inv.state
  return shareImage({
    chip: { label: t(`invoice.state.${state}`), tone: TONE[state] ?? "wash" },
    amount: formatUsd(BigInt(inv.amount)),
    line: t("og.i.line", {
      number: inv.paper.number ?? "",
      name: inv.sender.name,
      due: paperDate(inv.paper.due, { weekday: false, year: false }),
    }),
    serviceId: null,
    foot: t("og.foot"),
  })
}
