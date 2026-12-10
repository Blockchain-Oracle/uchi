"use client"
import type { TapView } from "@uchi/api"
import type { BillKind } from "@uchi/config"
import { t } from "@uchi/i18n"
import { Nfc, Printer } from "lucide-react"
import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { specFor } from "@/components/app/pay/spec"
import { UchiMark, Wordmark } from "@/components/uchi-mark"
import { BillerLogo, billerName } from "@/components/ui/biller"
import { Button } from "@/components/ui/button"
import { QR } from "@/components/ui/qr"
import { useLinkUrl } from "@/lib/app/link-url"

/**
 * The sticker as a printed card (A6, 105 × 148 mm): the QR of the same `/t` address, what it pays and the words to
 * tap or scan. Put on the page's body, over the app, so the printout holds the card alone (the app's panel would
 * otherwise contain a fixed layer).
 */
export function PrintSticker({ id, bill }: { id: string; bill: NonNullable<TapView["bill"]> }) {
  const url = useLinkUrl(id, "t")
  const numberKind = t(
    `pay.number.title.${specFor(bill.kind as BillKind, bill.serviceId).numberKind}`,
  ).toLowerCase()
  const [body, setBody] = useState<HTMLElement | null>(null)
  useEffect(() => setBody(document.body), [])
  if (!body) return null
  return createPortal(
    <div
      id="print-sticker"
      className="fixed inset-0 z-[60] flex flex-col items-center gap-6 overflow-auto bg-paper px-4 py-8 print:block print:bg-white print:p-0"
    >
      <style>
        {
          "@page { size: A6; margin: 0 } @media print { html, body { background: #fff } body > :not(#print-sticker) { display: none !important } #print-sticker { position: static } }"
        }
      </style>
      <article className="flex h-[148mm] w-[105mm] shrink-0 flex-col items-center justify-between rounded-[18px] border border-rule bg-white px-[8mm] py-[9mm] shadow-[0_1px_3px_rgb(22_22_23/0.08)] print:rounded-none print:border-0 print:shadow-none">
        <div className="flex w-full items-center justify-between">
          <span className="flex items-center gap-2">
            <UchiMark className="size-7" />
            <Wordmark />
          </span>
          <Nfc className="size-6" aria-hidden />
        </div>
        <div className="flex flex-col items-center gap-[5mm]">
          <QR value={url} size={236} label={t("t.print.cta")} />
          <p className="text-center font-display text-[26px] leading-tight font-semibold tracking-[-0.03em]">
            {t("t.print.cta")}
          </p>
        </div>
        <div className="flex w-full items-center gap-3 border-t border-rule pt-[4mm]">
          <BillerLogo serviceId={bill.serviceId} kind={bill.kind} size="size-9" />
          <p className="min-w-0 text-[13px] leading-snug text-mute">
            {t("t.print.line", {
              biller: billerName(bill.serviceId),
              numberKind,
              last4: bill.numberLast4,
            })}
            <br />
            {t("og.foot")}
          </p>
        </div>
      </article>
      <Button size="lg" onClick={() => window.print()} className="print:hidden">
        <Printer className="size-4" aria-hidden />
        {t("sticker.print")}
      </Button>
    </div>,
    body,
  )
}
