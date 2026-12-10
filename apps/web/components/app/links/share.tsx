"use client"
import { t } from "@uchi/i18n"
import { Download, FileDown, Link2, Share2 } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button, buttonClass } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy"
import { QR } from "@/components/ui/qr"
import { TelegramLogo, WhatsAppLogo } from "@/components/ui/share-logos"

/**
 * A link to hand on (DESIGN.md § Family pays): its QR on a white card, the address with Copy, and the places people
 * actually send things, WhatsApp first; the phone's own share sheet where it has one.
 */
export function LinkShare({
  url,
  text,
  title,
  money,
  line,
  file = "uchi-pay-link.png",
  pdf,
}: {
  url: string
  /** The message sent with the link ("Can you pay my Ikeja Electric bill? ₦1,000 · ADEBAYO F."). */
  text: string
  title: string
  /** The amount and bill under the QR, where nothing above shows them (left out on the link's own page). */
  money?: string
  line?: string
  /** The QR's file name when downloaded. */
  file?: string
  /** A paper to download beside the QR (an invoice's PDF): both downloads sit together, never one under a menu. */
  pdf?: { href: string; label: string }
}) {
  const [canShare, setCanShare] = useState(false)
  const qrBox = useRef<HTMLDivElement>(null)
  useEffect(() => setCanShare(typeof navigator !== "undefined" && "share" in navigator), [])
  const message = `${text} ${url}`
  const tile =
    "flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-[20px] border border-rule bg-card text-[12px] font-semibold transition-colors hover:bg-paper"

  return (
    <div className="flex flex-col gap-3">
      <section className="flex flex-col items-center gap-3 rounded-[26px] border border-rule bg-card p-5 text-center">
        <div ref={qrBox} className="rounded-[20px] bg-white p-3 ring-1 ring-rule">
          <QR value={url} size={176} label={t("link.qr.label")} />
        </div>
        {money ? (
          <div>
            <p className="font-display text-[30px] leading-none font-semibold tracking-[-0.04em] tabular-nums">
              {money}
            </p>
            {line ? <p className="mt-1.5 text-[14px] text-mute">{line}</p> : null}
          </div>
        ) : null}
      </section>

      <div className="flex h-12 items-center gap-2 rounded-md border border-input bg-card pr-1.5 pl-4">
        <Link2 className="size-4 shrink-0 text-mute" aria-hidden />
        <input
          readOnly
          value={url.replace(/^https?:\/\//, "")}
          aria-label={t("link.copy")}
          onFocus={(e) => e.currentTarget.select()}
          className="digits min-w-0 flex-1 bg-transparent text-[14px] outline-none"
        />
        <CopyButton text={url} label={t("link.copy")} compact />
      </div>

      <div className={canShare ? "grid grid-cols-3 gap-2" : "grid grid-cols-2 gap-2"}>
        <a
          href={`https://wa.me/?text=${encodeURIComponent(message)}`}
          target="_blank"
          rel="noreferrer"
          className={tile}
        >
          <WhatsAppLogo className="size-6" />
          {t("link.share.whatsapp")}
        </a>
        <a
          href={`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`}
          target="_blank"
          rel="noreferrer"
          className={tile}
        >
          <TelegramLogo className="size-6" />
          {t("link.share.telegram")}
        </a>
        {canShare ? (
          <button
            type="button"
            className={tile}
            onClick={() => void navigator.share({ title, text, url }).catch(() => undefined)}
          >
            <Share2 className="size-6" aria-hidden />
            {t("link.share.more")}
          </button>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          variant="quiet"
          className="flex-1 basis-[160px]"
          onClick={() => void downloadQr(qrBox.current, file)}
        >
          <Download className="size-4" aria-hidden />
          {t("link.qr.download")}
        </Button>
        {pdf ? (
          <a href={pdf.href} className={buttonClass("quiet", "md", "flex-1 basis-[160px]")}>
            <FileDown className="size-4" aria-hidden />
            {pdf.label}
          </a>
        ) : null}
      </div>
    </div>
  )
}

/** The QR as a 1024 px PNG, drawn from its own SVG. */
async function downloadQr(box: HTMLDivElement | null, name: string) {
  const svg = box?.querySelector("svg")
  if (!svg) return
  const xml = new XMLSerializer().serializeToString(svg)
  const img = new Image()
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`
  await img.decode()
  const canvas = document.createElement("canvas")
  canvas.width = 1024
  canvas.height = 1024
  canvas.getContext("2d")?.drawImage(img, 0, 0, 1024, 1024)
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"))
  if (!blob) return
  const a = document.createElement("a")
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
