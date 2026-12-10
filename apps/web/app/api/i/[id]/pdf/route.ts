import { InvoiceId } from "@uchi/api"
import { t } from "@uchi/i18n"
import { paperSizeFor, printToken, renderPdf, viewInvoice } from "@uchi/services"
import { db } from "@/lib/server/db"

/**
 * An invoice as PDF (C18): anyone with its link may have it, as they may read `/i`. Paid, it prints as the receipt.
 * Printed by Gotenberg from `/print/i/<id>`, A4 or Letter by the reader's language.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!InvoiceId.safeParse(id).success) return new Response("Not found", { status: 404 })
  const inv = await viewInvoice(db(), id, { viewer: null, device: null }, Date.now(), false)
  if (!inv?.paper) return new Response("Not found", { status: 404 })
  const size = paperSizeFor(req.headers.get("accept-language"))
  try {
    const pdf = await renderPdf(
      `/print/i/${id}?t=${encodeURIComponent(printToken(`invoice:${id}`))}&size=${size}`,
    )
    const paid = inv.state === "paid" || inv.state === "refunded"
    const name = `${paid ? "receipt" : "invoice"}-${inv.paper.number ?? id}.pdf`
    return new Response(pdf as BodyInit, {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${name}"`,
        "cache-control": "private, no-store",
      },
    })
  } catch {
    return new Response(t("print.unavailable"), { status: 503 })
  }
}
