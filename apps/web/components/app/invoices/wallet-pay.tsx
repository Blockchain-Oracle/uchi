"use client"
import type { InvoicePublicView } from "@uchi/api"
import { QDAY_WEB_FAUCET_URL } from "@uchi/config"
import { t } from "@uchi/i18n"
import { ArrowUpRight, Check, QrCode, Wallet } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import {
  accountOf,
  type BrowserWallet,
  type Connect,
  connectPhoneWallet,
  type Eip1193,
  findBrowserWallets,
  onAevum,
  signReceive,
  WalletError,
  walletBrowserLinks,
} from "@/components/app/links/wallet"
import { Button } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { LiveDot } from "@/components/ui/panel"
import { api } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { countdown, shortAddress, usd } from "@/lib/app/format"

type Step = "network" | "sign" | "send"
const STEPS: Step[] = ["network", "sign", "send"]
type Note = { id: string; values: Record<string, string> }
type Connected = { provider: Eip1193; name: string; icon: string | null; address: string }

/** How often a short wallet's balance is read again, so test dollars arriving show without a reload. */
const SHORT_READ_MS = 5_000

/**
 * Pay an invoice from a wallet (D-S06b-5), as a checkout (Abu, 10 Dec): connect, and the wallet shows as one row
 * with what it holds; Pay puts it on Aevum and asks it to sign tUSD8's ReceiveWithAuthorization once (to the
 * Invoices contract, for exactly the total, the invoice's id as its nonce); Uchi's relayer sends it. A wallet
 * without enough says so on its row, with test dollars and another wallet as the ways on.
 */
export function InvoiceWalletPay({
  invoice,
  open,
  onToggle,
  onPaid,
  onBusy,
  disabled = false,
}: {
  invoice: InvoicePublicView
  open: boolean
  onToggle: () => void
  onPaid: () => void
  onBusy: (busy: boolean) => void
  disabled?: boolean
}) {
  const [found, setFound] = useState<BrowserWallet[] | null>(null)
  const [coarse, setCoarse] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [wallet, setWallet] = useState<Connected | null>(null)
  const [balance, setBalance] = useState<bigint | null>(null)
  const [step, setStep] = useState<Step | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [holdUntil, setHoldUntil] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const since = useRef(Date.now())
  const total = BigInt(invoice.amount)

  useEffect(() => {
    if (!open) return
    setCoarse(window.matchMedia("(pointer: coarse)").matches)
    void findBrowserWallets().then(setFound)
  }, [open])
  const waiting = connecting || step !== null
  useEffect(() => {
    if (!waiting) return
    since.current = Date.now()
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [waiting])
  useEffect(() => onBusy(waiting), [waiting, onBusy])

  const read = useCallback(
    async (address: string) => {
      const r = await api.invoiceWalletBalance(invoice.id, address).catch(() => null)
      if (r) setBalance(BigInt(r.balance))
    },
    [invoice.id],
  )
  // short: read it again every few seconds (the faucet, or a transfer from elsewhere, lands without a reload)
  const short = wallet !== null && balance !== null && balance < total
  useEffect(() => {
    if (!short || !wallet || step) return
    const id = setInterval(() => void read(wallet.address), SHORT_READ_MS)
    return () => clearInterval(id)
  }, [short, wallet, step, read])

  async function connect(c: Connect, icon: string | null) {
    setNote(null)
    setConnecting(true)
    try {
      const w = await c()
      const address = await accountOf(w.provider)
      setWallet({ provider: w.provider, name: w.name, icon, address })
      setBalance(null)
      await read(address)
    } catch (e) {
      setNote(problemOf(e))
    } finally {
      setConnecting(false)
    }
  }

  async function pay() {
    if (!wallet) return
    setNote(null)
    try {
      setStep("network")
      await onAevum(wallet.provider)
      setStep("sign")
      const r = await api.invoiceWalletPrepare(invoice.id, wallet.address)
      if (r.kind === "condition") {
        setStep(null)
        // the chain moved since its row was read: read it again, the row says the rest
        if (r.id === "invoice-wallet-short") return void read(wallet.address)
        return setNote({ id: r.id, values: r.values })
      }
      setHoldUntil(Date.parse(r.expiresAt))
      const signature = await signReceive(wallet.provider, wallet.address, r.typedData as never)
      setStep("send")
      const out = await api.invoiceWalletSubmit(invoice.id, signature)
      if (out.kind === "condition") {
        setStep(null)
        return setNote({ id: out.id, values: out.values })
      }
      if (out.kind === "refused") {
        setStep(null)
        return setNote({ id: "wallet-unsupported", values: {} })
      }
      onPaid()
      void wallet.provider.disconnect?.().catch(() => undefined)
    } catch (e) {
      setStep(null)
      setNote(problemOf(e))
    }
  }

  function another() {
    void wallet?.provider.disconnect?.().catch(() => undefined)
    setWallet(null)
    setBalance(null)
    setNote(null)
  }

  if (!open)
    return (
      <Button variant="quiet" className="w-full" disabled={disabled} onClick={onToggle}>
        <Wallet className="size-4" aria-hidden />
        {t("i.pay.wallet")}
      </Button>
    )

  const slow = waiting && step !== "send" && now - since.current > 10_000
  const here = typeof window === "undefined" ? "" : window.location.href
  return (
    <section className="flex flex-col gap-3 rounded-[24px] border border-rule bg-paper/60 p-4">
      <p className="font-semibold">{t("i.wallet.title")}</p>

      {wallet ? (
        <div className="flex items-center gap-3 rounded-2xl bg-card px-3.5 py-3 ring-1 ring-rule">
          {wallet.icon ? (
            <img
              src={wallet.icon}
              alt=""
              width={32}
              height={32}
              className="size-8 shrink-0 rounded-lg"
            />
          ) : (
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-wash">
              <Wallet className="size-4" aria-hidden />
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-semibold">{wallet.name}</span>
            <span className="digits block truncate text-[13px] text-mute">
              {shortAddress(wallet.address)}
            </span>
          </span>
          <span className="shrink-0 text-right">
            <span className="block text-[12px] text-mute">{t("i.balance")}</span>
            <span
              className={cn(
                "amount block text-[16px] font-semibold",
                short && "text-warning",
                balance === null && "text-mute",
              )}
            >
              {balance === null ? "…" : usd(balance)}
            </span>
          </span>
        </div>
      ) : null}

      {step ? (
        <ol className="flex flex-col gap-1">
          {STEPS.map((s, i) => {
            const at = STEPS.indexOf(step)
            const state = i < at ? "done" : i === at ? "now" : "next"
            return (
              <li key={s} className="flex min-h-10 items-center gap-3">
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
      ) : wallet ? (
        balance === null ? null : short ? (
          <div className="flex flex-col gap-2">
            <p className="flex items-start gap-2 text-[14px] text-body">
              <LiveDot />
              {t("i.wallet.short", { usd: usd(total) })}
            </p>
            <div className="flex flex-wrap gap-2">
              <a
                href={QDAY_WEB_FAUCET_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-wash px-4 text-[14px] font-semibold hover:bg-rule"
              >
                {t("i.wallet.faucet")}
                <ArrowUpRight className="size-3.5" aria-hidden />
              </a>
              <button
                type="button"
                onClick={another}
                className="inline-flex h-10 items-center rounded-full px-4 text-[14px] font-semibold hover:bg-wash"
              >
                {t("i.wallet.another")}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <Button size="lg" className="w-full" disabled={disabled} onClick={() => void pay()}>
              {t("i.wallet.pay", { usd: usd(total), wallet: wallet.name })}
            </Button>
            <button
              type="button"
              onClick={another}
              className="mx-auto inline-flex h-9 items-center rounded-full px-3 text-[13px] font-semibold text-mute hover:bg-wash hover:text-ink"
            >
              {t("i.wallet.another")}
            </button>
          </div>
        )
      ) : connecting ? (
        <p className="flex items-center gap-2 text-[15px] font-medium">
          <LiveDot />
          {t("i.wallet.step.connect")}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {found === null ? null : found.length > 0 ? (
            found.map((w) => (
              <Button
                key={w.id}
                variant="secondary"
                className="w-full justify-start"
                onClick={() =>
                  void connect(async () => ({ provider: w.provider, name: w.name }), w.icon ?? null)
                }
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
          <Button
            variant="quiet"
            className="w-full"
            onClick={() => void connect(connectPhoneWallet, null)}
          >
            <QrCode className="size-4" aria-hidden />
            {t(coarse ? "p.wallet.connect.app" : "p.wallet.connect.qr")}
          </Button>
        </div>
      )}

      {slow ? <p className="text-[14px] text-mute">{t("p.wallet.waiting")}</p> : null}
      {note ? <ConditionLine id={note.id} values={note.values} /> : null}
    </section>
  )
}

function problemOf(e: unknown): Note {
  if (e instanceof WalletError)
    return e.reason === "cancelled"
      ? { id: "wallet-cancelled", values: {} }
      : {
          id: e.reason === "wrong-network" ? "wallet-wrong-network" : "wallet-unsupported",
          values: {},
        }
  if (isRejected(e)) return { id: "wallet-cancelled", values: {} }
  return { id: "system", values: {} }
}

function isRejected(e: unknown): boolean {
  const msg = String((e as { message?: string })?.message ?? "").toLowerCase()
  return msg.includes("reject") || msg.includes("closed") || msg.includes("cancel")
}
