import { t } from "@uchi/i18n"
import { isMonth, paperSizeFor, printToken, renderPdf } from "@uchi/services"
import { viewer } from "@/lib/server/session"

/** The month's statement as PDF (A25), for the signed-in account only. */
export async function GET(req: Request, { params }: { params: Promise<{ month: string }> }) {
  const { month } = await params
  const v = await viewer()
  if (!v) return new Response(t("statement.signIn"), { status: 401 })
  if (!isMonth(month)) return new Response(t("statement.badMonth"), { status: 400 })
  const size = paperSizeFor(req.headers.get("accept-language"))
  const token = printToken(`statement:${v.accountId}:${month}`)
  try {
    const pdf = await renderPdf(
      `/print/statement/${month}?a=${encodeURIComponent(v.accountId)}&t=${encodeURIComponent(token)}&size=${size}`,
    )
    return new Response(pdf as BodyInit, {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="uchi-statement-${month}.pdf"`,
        "cache-control": "private, no-store",
      },
    })
  } catch {
    return new Response(t("print.unavailable"), { status: 503 })
  }
}
