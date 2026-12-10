"use client"
import type { InvoicePublicView } from "@uchi/api"
import { AEVUM_CHAIN_ID, AEVUM_CONTRACTS } from "@uchi/config"
import { t } from "@uchi/i18n"
import { ArrowDownToLine, Check } from "lucide-react"
import { formatUnits } from "viem"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy"
import { LiveDot } from "@/components/ui/panel"
import { QR } from "@/components/ui/qr"
import { usd } from "@/lib/app/format"

/** The address on one line, its ends kept: what people check against their wallet's screen. */
const lineAddress = (a: string) => `${a.slice(0, 8)}…${a.slice(-8)}`

/**
 * Pay an invoice by plain transfer (S07): its own address on Aevum, as a QR a phone wallet fills the transfer from
 * (EIP-681: the token, the chain, the address and the exact amount), and as text to copy into any wallet or an
 * exchange. Nothing to sign in to or connect: the worker sees the money arrive and pays the invoice with it through
 * the Invoices contract, which checks the sender's signature first. Live: what has arrived, and the rest.
 */
export function InvoiceTransferPay({
  invoice,
  open,
  onToggle,
  disabled = false,
}: {
  invoice: InvoicePublicView
  open: boolean
  onToggle: () => void
  disabled?: boolean
}) {
  const to = invoice.transfer
  if (!to) return null
  const total = BigInt(invoice.amount)
  const got = BigInt(to.received)
  const first = invoice.sender.first || invoice.sender.name
  const amount = formatUnits(total, 6)
  const uri = `ethereum:${AEVUM_CONTRACTS.tusd8}@${AEVUM_CHAIN_ID}/transfer?address=${to.address}&uint256=${total}`

  if (!open)
    return (
      <Button variant="quiet" className="w-full" disabled={disabled} onClick={onToggle}>
        <ArrowDownToLine className="size-4" aria-hidden />
        {t("i.transfer.open")}
      </Button>
    )

  return (
    <section className="flex flex-col gap-4 rounded-[24px] border border-rule bg-paper/60 p-4">
      <div>
        <p className="font-semibold">{t("i.transfer.title")}</p>
        <p className="mt-1 text-body-sm text-pretty text-mute">
          {t("i.transfer.line", { usd: usd(total) })}
        </p>
      </div>
      <div className="self-center rounded-[20px] bg-white p-3 ring-1 ring-rule">
        <QR value={uri} size={168} label={t("i.transfer.qr")} />
      </div>
      <dl className="flex flex-col gap-2.5">
        <Row label={t("i.transfer.address")}>
          <span className="digits min-w-0 flex-1 truncate text-[14px]" title={to.address}>
            <span aria-hidden>{lineAddress(to.address)}</span>
            <span className="sr-only">{to.address}</span>
          </span>
          <CopyButton text={to.address} />
        </Row>
        <Row label={t("i.transfer.amount")}>
          <span className="digits min-w-0 flex-1 truncate text-[14px]">{amount} tUSD8</span>
          <CopyButton text={amount} />
        </Row>
        <Row label={t("i.transfer.network")}>
          <span className="min-w-0 flex-1 truncate py-1.5 text-[14px]">
            {t("i.transfer.networkValue", { chain: AEVUM_CHAIN_ID })}
          </span>
        </Row>
      </dl>
      <p
        className="flex items-start gap-2 rounded-2xl bg-card px-3.5 py-3 text-[14px] font-medium"
        aria-live="polite"
      >
        {got >= total ? (
          <>
            <Check className="mt-0.5 size-4 shrink-0 text-delivered" aria-hidden />
            {t("i.transfer.arrived", { usd: usd(total) })}
          </>
        ) : got > 0n ? (
          <>
            <LiveDot />
            {t("i.transfer.part", { got: usd(got), rest: usd(total - got) })}
          </>
        ) : (
          <>
            <LiveDot />
            {t("i.transfer.waiting", { usd: usd(total) })}
          </>
        )}
      </p>
      <p className="text-[13px] text-pretty text-mute">
        {t("i.transfer.fine", { first, usd: usd(total) })}
      </p>
    </section>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="label text-mute">{label}</dt>
      <dd className="mt-1 flex items-center gap-2 rounded-full border border-rule bg-card py-1 pr-1 pl-4">
        {children}
      </dd>
    </div>
  )
}
