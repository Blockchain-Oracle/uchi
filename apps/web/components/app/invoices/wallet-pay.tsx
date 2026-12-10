"use client"
import type { InvoicePublicView } from "@uchi/api"
import { QDAY_WEB_FAUCET_URL } from "@uchi/config"
import { t } from "@uchi/i18n"
import { Check, QrCode, Wallet } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import {
  accountOf,
  type BrowserWallet,
  type Connect,
  connectPhoneWallet,
  findBrowserWallets,
  onAevum,
  signReceive,
  WalletError,
  walletBrowserLinks,
} from "@/components/app/links/wallet"
import { Button } from "@/components/ui/button"
import { ConditionLine, fixLabel } from "@/components/ui/condition"
import { api } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { countdown, shortAddress } from "@/lib/app/format"

type Step = "connect" | "network" | "sign" | "send"
const STEPS: Step[] = ["connect", "network", "sign", "send"]
type Note = { id: string; values: Record<string, string> }

/**
 * Pay an invoice from a wallet (D-S06b-5): connect, put it on Aevum, sign tUSD8's ReceiveWithAuthorization once
 * (to the Invoices contract, for exactly the total, with the invoice's id as its nonce); Uchi's relayer sends it.
 * The steps look like a pay link's; the wallet holds the invoice for 10 minutes while it signs.
 */
export function InvoiceWalletPay({
  invoice,
  onPaid,
  onBusy,
  disabled = false,
}: {
  invoice: InvoicePublicView
  onPaid: () => void
  onBusy: (busy: boolean) => void
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [found, setFound] = useState<BrowserWallet[] | null>(null)
  const [coarse, setCoarse] = useState(false)
  const [step, setStep] = useState<Step | null>(null)
  const [who, setWho] = useState<{ name: string; address: string | null } | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [holdUntil, setHoldUntil] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [onNetwork, setOnNetwork] = useState(false)
  const since = useRef(Date.now())

  useEffect(() => {
    if (!open) return
    setCoarse(window.matchMedia("(pointer: coarse)").matches)
    void findBrowserWallets().then(setFound)
  }, [open])
  useEffect(() => {
    if (!step) return
    since.current = Date.now()
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [step])
  const busy = step !== null
  useEffect(() => onBusy(busy), [busy, onBusy])

  const go = async (connect: Connect) => {
    setNote(null)
    setStep("connect")
    try {
      const w = await connect()
      setWho({ name: w.name, address: null })
      const address = await accountOf(w.provider)
      setWho({ name: w.name, address })
      setStep("network")
      await onAevum(w.provider)
      setOnNetwork(true)
      setStep("sign")
      const r = await api.invoiceWalletPrepare(invoice.id, address)
      if (r.kind === "condition") {
        setNote({ id: r.id, values: r.values })
        setStep(null)
        return
      }
      setHoldUntil(Date.parse(r.expiresAt))
      const signature = await signReceive(w.provider, address, r.typedData as never)
      setStep("send")
      const out = await api.invoiceWalletSubmit(invoice.id, signature)
      if (out.kind === "condition") {
        setNote({ id: out.id, values: out.values })
        setStep(null)
        return
      }
      if (out.kind === "refused") {
        setNote({ id: "wallet-unsupported", values: {} })
        setStep(null)
        return
      }
      onPaid()
      void w.provider.disconnect?.().catch(() => undefined)
    } catch (e) {
      setStep(null)
      if (e instanceof WalletError) {
        setNote(
          e.reason === "cancelled"
            ? { id: "wallet-cancelled", values: {} }
            : {
                id: e.reason === "wrong-network" ? "wallet-wrong-network" : "wallet-unsupported",
                values: {},
              },
        )
      } else if (isRejected(e)) {
        setNote({ id: "wallet-cancelled", values: {} })
      } else {
        setNote({ id: "system", values: {} })
      }
    }
  }

  if (!open)
    return (
      <Button variant="quiet" className="w-full" disabled={disabled} onClick={() => setOpen(true)}>
        <Wallet className="size-4" aria-hidden />
        {t("i.pay.wallet")}
      </Button>
    )

  const quiet = busy && step !== "send" && now - since.current > 10_000
  const here = typeof window === "undefined" ? "" : window.location.href
  return (
    <section className="flex flex-col gap-3 rounded-[24px] border border-rule bg-paper/60 p-4">
      <p className="font-semibold">{t("i.wallet.title")}</p>
      {busy || who ? (
        <ol className="flex flex-col gap-1">
          {STEPS.map((s, i) => {
            const at = step ? STEPS.indexOf(step) : who?.address ? -1 : 0
            const kept = (s === "connect" && who?.address) || (s === "network" && onNetwork)
            const state =
              step === null ? (kept ? "done" : "next") : i < at ? "done" : i === at ? "now" : "next"
            return (
              <li key={s} className="flex min-h-11 items-center gap-3">
                <span
                  aria-hidden
                  className={cn(
                    "grid size-7 shrink-0 place-items-center rounded-full",
                    state === "done" ? "bg-ink text-on-ink" : "bg-wash",
                  )}
                >
                  {state === "done" ? (
                    <Check className="size-4" />
                  ) : state === "now" ? (
                    <span className="size-2 rounded-full bg-live motion-safe:animate-pulse" />
                  ) : (
                    <span className="digits text-[12px] text-mute">{i + 1}</span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      "block text-[15px]",
                      state === "next" ? "text-mute" : "font-medium",
                    )}
                  >
                    {t(`i.wallet.step.${s}`)}
                  </span>
                  {s === "connect" && who?.address ? (
                    <span className="block text-[13px] text-mute">
                      {who.name} · <span className="digits">{shortAddress(who.address)}</span>
                    </span>
                  ) : null}
                  {s === "sign" && state === "now" && holdUntil ? (
                    <span className="digits block text-[13px] text-mute">
                      {t("i.wallet.hold", { time: countdown(holdUntil, now) })}
                    </span>
                  ) : null}
                </span>
              </li>
            )
          })}
        </ol>
      ) : null}
      {quiet ? <p className="text-[14px] text-mute">{t("p.wallet.waiting")}</p> : null}
      {note ? (
        <ConditionLine
          id={note.id}
          values={note.values}
          action={
            note.id === "invoice-wallet-short" ? (
              <a
                href={QDAY_WEB_FAUCET_URL}
                target="_blank"
                rel="noreferrer"
                className="font-semibold underline-offset-4 hover:underline"
              >
                {fixLabel("wallet-not-enough")}
              </a>
            ) : null
          }
        />
      ) : null}
      {busy ? null : (
        <div className="flex flex-col gap-2">
          {found === null ? null : found.length > 0 ? (
            found.map((w) => (
              <Button
                key={w.id}
                variant="secondary"
                className="w-full justify-start"
                onClick={() => void go(async () => ({ provider: w.provider, name: w.name }))}
              >
                {w.icon ? (
                  <img
                    src={w.icon}
                    alt=""
                    width={22}
                    height={22}
                    className="size-[22px] rounded-md"
                  />
                ) : null}
                {t("p.wallet.connect.injected", { wallet: w.name })}
              </Button>
            ))
          ) : coarse ? (
            <>
              <p className="text-[14px] text-mute">{t("p.wallet.none")}</p>
              <div className="grid grid-cols-2 gap-2 min-[380px]:grid-cols-4">
                {walletBrowserLinks(here).map((l) => (
                  <a
                    key={l.name}
                    href={l.href}
                    className="flex h-11 items-center justify-center rounded-2xl border border-rule bg-card text-[14px] font-semibold hover:bg-paper"
                  >
                    {l.name}
                  </a>
                ))}
              </div>
            </>
          ) : null}
          <Button variant="quiet" className="w-full" onClick={() => void go(connectPhoneWallet)}>
            <QrCode className="size-4" aria-hidden />
            {t(coarse ? "p.wallet.connect.app" : "p.wallet.connect.qr")}
          </Button>
        </div>
      )}
    </section>
  )
}

function isRejected(e: unknown): boolean {
  const msg = String((e as { message?: string })?.message ?? "").toLowerCase()
  return msg.includes("reject") || msg.includes("closed") || msg.includes("cancel")
}
