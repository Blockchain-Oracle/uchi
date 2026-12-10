"use client"
import { useQueryClient } from "@tanstack/react-query"
import type { InvoicePublicView } from "@uchi/api"
import { AEVUM_EXPLORER_URL } from "@uchi/config"
import { localeTag, t } from "@uchi/i18n"
import {
  ArrowUpRight,
  Ban,
  Clock3,
  ClockAlert,
  FileDown,
  ScanFace,
  Share2,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react"
import { useState } from "react"
import { AddMoney } from "@/components/app/add-money"
import { useMe } from "@/components/app/providers"
import { Button, ButtonLink } from "@/components/ui/button"
import { ConditionLine, fixLabel } from "@/components/ui/condition"
import { LiveDot, Panel } from "@/components/ui/panel"
import { TestNetworkChip } from "@/components/ui/qday"
import { useHref } from "@/lib/app/base"
import { api, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { shortAddress, usd } from "@/lib/app/format"
import { useLive } from "@/lib/app/live"
import { signHash, signIn, useMethodName } from "@/lib/app/passkey"
import { InvoicePaper, paperDate } from "./paper"
import { InvoiceTransferPay } from "./transfer-pay"
import { InvoiceWalletPay } from "./wallet-pay"

type Note = { id: string; values: Record<string, string> }

/**
 * Pay an invoice (`/i/<id>`, DESIGN.md § Invoices): a sentence naming the sender, the paper exactly as signed and
 * checked on Aevum, and beside it a checkout (Abu, 10 Dec): an Uchi account with Face ID first (signing in happens
 * right here, then the account and its balance show), then a wallet (one row with what it holds), then a plain
 * transfer to the invoice's own address. Live: someone else paying, money arriving at the address, paid, cancelled
 * and a corrected copy show as they happen.
 */
export function PayInvoice({ initial }: { initial: InvoicePublicView }) {
  const qc = useQueryClient()
  const href = useHref()
  const me = useMe().data
  const method = useMethodName()
  const [inv, setInv] = useState(initial)
  const [busy, setBusy] = useState<"face" | "wallet" | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [adding, setAdding] = useState(false)
  const [signing, setSigning] = useState(false)
  const [other, setOther] = useState<"wallet" | "transfer" | null>(null)
  const done = ["paid", "refunded", "cancelled"].includes(inv.state)
  const refresh = async () => setInv(await api.publicInvoice(inv.id))
  useLive(
    `invoice=${inv.id}`,
    (e) => {
      if (e.type === "invoice") setInv(e.invoice)
    },
    { poll: refresh, done },
  )

  const broken = inv.signature === "invalid"
  // this page's own payment holds the lease: it isn't "someone" paying (a wallet has no account the server could
  // name it by, so only the page knows the lease is its own)
  const mine = inv.leaseMine || busy !== null
  const state = broken
    ? "broken"
    : inv.state === "paying" && mine
      ? inv.daysOverdue > 0
        ? "overdue"
        : "open"
      : inv.state
  const paper = inv.paper
  const name = inv.sender.name
  const first = inv.sender.first
  const total = usd(inv.amount)

  async function payWithFace() {
    setBusy("face")
    setNote(null)
    const prepared = await api.invoicePayPrepare(inv.id).catch(() => null)
    if (!prepared) return stop({ id: "system", values: {} })
    if (prepared.kind === "condition") return stop(prepared)
    const s = await signHash(prepared)
    if (!s.ok) {
      void api.invoiceOpCancel(prepared.userOpHash).catch(() => undefined)
      return stop(
        s.reason === "cancelled"
          ? { id: "signature-cancelled", values: {} }
          : { id: "system", values: {} },
      )
    }
    const out = await api.invoiceOpSubmit(prepared.userOpHash, s.value).catch(() => null)
    if (out?.kind === "sent" && out.status !== "failed") {
      await refresh().catch(() => undefined)
      void qc.invalidateQueries({ queryKey: keys.me })
      setBusy(null)
      return
    }
    if (out?.kind === "condition") return stop(out)
    stop({ id: "system", values: {} })
  }
  // the checkout's sign-in: the passkey prompt here, no page change; the account and its balance show after
  async function signInHere() {
    setSigning(true)
    setNote(null)
    const r = await signIn()
    setSigning(false)
    if (r.ok) {
      qc.setQueryData(keys.me, r.value)
      void qc.invalidateQueries({ queryKey: keys.me })
      return
    }
    setNote({ id: r.reason === "cancelled" ? "invoice-sign-in-none" : "system", values: {} })
  }
  function stop(n: Note) {
    setBusy(null)
    setNote(n)
    void refresh().catch(() => undefined)
  }

  // the sender opening their own link reads it as theirs, not as a bill sent to them
  const heading =
    inv.own && inv.paper?.to.name
      ? t("i.heading.own", { client: inv.paper.to.name })
      : inv.state === "refunded"
        ? t("i.heading.refunded", { name, usd: usd(BigInt(inv.amount)) })
        : inv.state === "cancelled"
          ? name
            ? t("i.heading.cancelled", { name })
            : t("i.heading.cancelledAnon")
          : inv.state === "paid"
            ? t("i.heading.paid", { name })
            : t("i.heading.open", { name })

  return (
    <div data-wide className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <header className="flex flex-col gap-3">
        <h1 className="font-display text-[30px] leading-[34px] font-semibold tracking-[-0.04em] text-balance">
          {heading}
        </h1>
        {broken ? (
          <p className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-danger">
            <ShieldAlert className="size-4" aria-hidden />
            {t("i.signed.broken")}
          </p>
        ) : inv.signature === "pending" ? (
          <p className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-mute">
            <LiveDot />
            {t("i.signed.pending", { first })}
          </p>
        ) : (
          <a
            href={`${AEVUM_EXPLORER_URL}/address/${inv.sender.address}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex flex-wrap items-center gap-1.5 text-[13px] font-semibold text-delivered"
          >
            <ShieldCheck className="size-4" aria-hidden />
            {/* a sender whose account was deleted left no name: the words don't need one */}
            {first ? t("i.signed.ok", { first }) : t("i.signed.okAnon")}
            {/* under 400 px the address drops so the line stays on one row (DESIGN.md) */}
            <span className="digits font-normal text-mute max-[400px]:hidden">
              {shortAddress(inv.sender.address)}
            </span>
            <ArrowUpRight className="size-3.5 text-mute" aria-hidden />
          </a>
        )}
      </header>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-6">
        {paper ? (
          <InvoicePaper
            paper={paper}
            state={state}
            paid={inv.paid}
            className={cn(inv.state === "cancelled" && "opacity-55")}
          />
        ) : (
          <Panel className="text-body-sm text-mute">{t("i.gone")}</Panel>
        )}

        {/* a stopped invoice says so first on a phone, above its faded paper */}
        <div
          className={cn(
            "flex flex-col gap-3 lg:sticky lg:top-9",
            (broken || inv.state === "cancelled") && "max-lg:order-first",
          )}
        >
          {broken ? (
            <section className="flex flex-col gap-3 rounded-xl bg-danger-surface p-5 sm:p-6">
              <p className="flex items-center gap-2 font-semibold text-danger">
                <ShieldAlert className="size-5" aria-hidden />
                {t("i.broken.title")}
              </p>
              <p className="text-body-sm text-[#6b2318]">{t("i.broken.body")}</p>
            </section>
          ) : inv.state === "cancelled" ? (
            <section className="flex flex-col gap-2 rounded-xl bg-wash p-5 sm:p-6">
              <p className="flex items-center gap-2 font-semibold">
                <Ban className="size-5" aria-hidden />
                {first ? t("i.cancelled.title", { first }) : t("i.cancelled.titleAnon")}
              </p>
              {inv.cancelled?.replacedBy ? (
                <>
                  <p className="text-body-sm text-body">
                    {t("i.replaced.body", { number: inv.cancelled.replacedBy.number ?? "" })}
                  </p>
                  <ButtonLink
                    href={href(`/i/${inv.cancelled.replacedBy.id}`)}
                    className="mt-2 w-full"
                  >
                    {t("i.replaced.open", { number: inv.cancelled.replacedBy.number ?? "" })}
                  </ButtonLink>
                </>
              ) : (
                <p className="text-body-sm text-body">
                  {first ? t("i.cancelled.body", { first }) : t("i.cancelled.bodyAnon")}
                </p>
              )}
            </section>
          ) : inv.state === "paid" || inv.state === "refunded" ? (
            <Paid inv={inv} />
          ) : inv.state === "paying" && !mine ? (
            <Panel className="flex flex-col gap-3">
              <p className="flex items-center gap-2 font-semibold">
                <LiveDot />
                {t("i.paying.title")}
              </p>
              <p className="text-body-sm text-mute">{t("i.paying.body")}</p>
              <Button variant="quiet" disabled className="w-full">
                <ScanFace className="size-4" aria-hidden />
                {t("i.pay.short", { usd: total })}
              </Button>
            </Panel>
          ) : (
            <Panel className="flex flex-col">
              <div className="max-lg:hidden">
                <p className="label text-mute">{t("i.due.label")}</p>
                <p className="amount mt-2 font-display text-money-lg">{total}</p>
              </div>
              <div className="lg:mt-4">
                <span
                  className={cn(
                    "inline-flex h-8 items-center gap-2 rounded-full px-3 font-mono text-[13px] tracking-[0.04em]",
                    inv.state === "overdue" ? "bg-warning-surface text-warning" : "bg-wash",
                  )}
                >
                  {inv.state === "overdue" ? (
                    <ClockAlert className="size-[15px]" aria-hidden />
                  ) : (
                    <Clock3 className="size-[15px]" aria-hidden />
                  )}
                  {dueChip(inv)}
                </span>
              </div>

              {inv.own ? (
                <div className="mt-5 rounded-lg bg-wash px-4 py-3.5 text-body-sm">
                  <p className="font-semibold">{t("i.own.title")}</p>
                  <p className="mt-0.5 text-body">{t("i.own.body")}</p>
                  <ButtonLink
                    href={href(`/invoices/${inv.id}`)}
                    variant="secondary"
                    size="sm"
                    className="mt-3"
                  >
                    <Share2 className="size-4" aria-hidden />
                    {t("i.own.open")}
                  </ButtonLink>
                </div>
              ) : (
                <div className="mt-5 grid gap-2.5">
                  {me?.signedIn ? (
                    <AccountRow
                      name={me.displayName || shortAddress(me.address)}
                      balance={BigInt(me.balance ?? me.lastBalance ?? "0")}
                      total={BigInt(inv.amount)}
                    />
                  ) : null}
                  {me?.signedIn &&
                  BigInt(me.balance ?? me.lastBalance ?? "0") < BigInt(inv.amount) &&
                  me.starter !== "pending" ? (
                    <Button size="lg" className="w-full" onClick={() => setAdding(true)}>
                      {fixLabel("not-enough-dollars")}
                    </Button>
                  ) : me?.signedIn ? (
                    <Button
                      size="lg"
                      className="w-full"
                      busy={busy === "face"}
                      disabled={busy !== null}
                      onClick={() => void payWithFace()}
                    >
                      <ScanFace className="size-5" aria-hidden />
                      {t("i.pay.face", { usd: total, method })}
                    </Button>
                  ) : (
                    <Button
                      size="lg"
                      className="w-full"
                      busy={signing}
                      disabled={busy !== null || signing}
                      onClick={() => void signInHere()}
                    >
                      <ScanFace className="size-5" aria-hidden />
                      {t("i.pay.signIn", { method })}
                    </Button>
                  )}
                  {note ? (
                    <ConditionLine
                      id={note.id}
                      values={note.values}
                      action={
                        note.id === "not-enough-dollars" ? (
                          <button
                            type="button"
                            onClick={() => setAdding(true)}
                            className="font-semibold underline underline-offset-4"
                          >
                            {fixLabel("not-enough-dollars")}
                          </button>
                        ) : null
                      }
                    />
                  ) : null}
                  {busy === "wallet" ? null : (
                    <p className="pt-1 text-center text-[13px] text-mute">{t("i.pay.or")}</p>
                  )}
                  {other === "transfer" ? null : (
                    <InvoiceWalletPay
                      invoice={inv}
                      open={other === "wallet"}
                      onToggle={() => setOther("wallet")}
                      onPaid={() => void refresh()}
                      onBusy={(b) => setBusy(b ? "wallet" : null)}
                      disabled={busy === "face"}
                    />
                  )}
                  {busy === "wallet" ? null : (
                    <InvoiceTransferPay
                      invoice={inv}
                      open={other === "transfer"}
                      onToggle={() => setOther("transfer")}
                      disabled={busy === "face"}
                    />
                  )}
                  {other ? (
                    <button
                      type="button"
                      disabled={busy === "wallet"}
                      onClick={() => setOther(null)}
                      className="mx-auto inline-flex h-9 items-center rounded-full px-3 text-[13px] font-semibold text-mute hover:bg-wash hover:text-ink disabled:opacity-40"
                    >
                      {t("i.pay.otherWays")}
                    </button>
                  ) : null}
                </div>
              )}

              <p className="mt-5 flex items-start gap-2 text-body-sm text-body">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-delivered" aria-hidden />
                {t("i.shield", { first })}
              </p>
              {/* only a signed-in payer is known: a wallet may have paid before without Uchi knowing it */}
              {inv.own || !me?.signedIn ? null : (
                <p className="mt-2 text-[12px] text-mute">
                  {inv.paidBefore ? t("i.paidBefore", { first }) : t("i.firstTime", { first })}
                </p>
              )}
            </Panel>
          )}

          <div className="flex items-center justify-between gap-3 px-1 text-body-sm">
            <TestNetworkChip mark />
            <span className="flex items-center gap-4">
              {paper ? (
                <a
                  href={`/api/i/${inv.id}/pdf`}
                  className="inline-flex items-center gap-1.5 font-semibold hover:underline"
                >
                  <FileDown className="size-4" aria-hidden />
                  {t("i.pdf")}
                </a>
              ) : null}
            </span>
          </div>
        </div>
      </div>
      <AddMoney open={adding} onClose={() => setAdding(false)} />
    </div>
  )
}

/** The payer's own Uchi account in the checkout: who, and what it holds against the total. */
function AccountRow({ name, balance, total }: { name: string; balance: bigint; total: bigint }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-card px-3.5 py-3 ring-1 ring-rule">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-ink text-on-ink">
        <ScanFace className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] text-mute">{t("i.account.title")}</span>
        <span className="block truncate text-[15px] font-semibold">{name}</span>
      </span>
      <span className="shrink-0 text-right">
        <span className="block text-[12px] text-mute">{t("i.balance")}</span>
        <span
          className={cn(
            "amount block text-[16px] font-semibold",
            balance < total && "text-warning",
          )}
        >
          {usd(balance)}
        </span>
      </span>
    </div>
  )
}

function dueChip(inv: InvoicePublicView): string {
  if (!inv.paper) return ""
  const due = paperDate(inv.paper.due, { weekday: false, year: false })
  if (inv.state === "overdue")
    return inv.daysOverdue === 1
      ? t("i.due.overdueOne", { due })
      : t("i.due.overdue", { due, n: inv.daysOverdue })
  const days = Math.round(
    (Date.parse(`${inv.paper.due}T00:00:00Z`) - Date.parse(new Date().toISOString().slice(0, 10))) /
      86_400_000,
  )
  return days <= 0
    ? t("i.due.today", { due })
    : days === 1
      ? t("i.due.tomorrow", { due })
      : t("i.due.in", { due, n: days })
}

/** Paid: the receipt in place, the payment on Aevum, the PDF, and the one quiet way to get paid with Uchi too. */
function Paid({ inv }: { inv: InvoicePublicView }) {
  const href = useHref()
  const [email, setEmail] = useState("")
  const [sent, setSent] = useState<"queued" | "refused" | "invalid" | null>(null)
  const at = inv.paid ? new Date(inv.paid.at) : null
  return (
    <Panel className="flex flex-col gap-3">
      <span
        className={cn(
          "inline-flex h-7 w-fit items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold",
          inv.state === "refunded"
            ? "bg-refund-surface text-refund"
            : "bg-delivered-surface text-delivered",
        )}
      >
        {t(inv.state === "refunded" ? "invoice.state.refunded" : "invoice.state.paid")}
      </span>
      <p className="amount font-display text-money-lg">{usd(inv.amount)}</p>
      {inv.paid && at ? (
        <p className="text-body-sm text-mute">
          {t("i.paid.line", {
            at: new Intl.DateTimeFormat(localeTag(), {
              weekday: "short",
              day: "numeric",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
              timeZone: "Africa/Lagos",
            }).format(at),
          })}{" "}
          <span className="digits">{shortAddress(inv.paid.payer)}</span>
        </p>
      ) : null}
      {inv.paid?.tx ? (
        <a
          href={`${AEVUM_EXPLORER_URL}/tx/${inv.paid.tx}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex w-fit items-center gap-1.5 text-body-sm font-semibold hover:underline"
        >
          {t("i.paid.aevum")}
          <ArrowUpRight className="size-4" aria-hidden />
        </a>
      ) : null}
      {inv.refunded ? (
        <a
          href={`${AEVUM_EXPLORER_URL}/tx/${inv.refunded.tx}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex w-fit items-center gap-1.5 text-body-sm font-semibold text-refund hover:underline"
        >
          {t("i.refunded.line")}
          <ArrowUpRight className="size-4" aria-hidden />
        </a>
      ) : null}
      <a
        href={`/api/i/${inv.id}/pdf`}
        className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-wash text-[15px] font-semibold hover:bg-rule"
      >
        <FileDown className="size-4" aria-hidden />
        {t("i.paid.receipt")}
      </a>
      <form
        className="flex flex-col gap-2"
        onSubmit={async (e) => {
          e.preventDefault()
          const r = await api.invoiceReceipt(inv.id, email).catch(() => null)
          setSent(r?.kind === "queued" ? "queued" : r?.kind === "invalid" ? "invalid" : "refused")
        }}
      >
        <label htmlFor="receipt-email" className="text-body-sm font-semibold">
          {t("i.paid.emailLabel")}
        </label>
        <div className="flex gap-2">
          <input
            id="receipt-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="h-11 min-w-0 flex-1 rounded-full border border-input bg-card px-4 text-[15px] outline-none focus:border-ink focus:ring-3 focus:ring-ink/15"
          />
          <Button type="submit" variant="secondary" disabled={!email}>
            {t("i.paid.emailSend")}
          </Button>
        </div>
        {sent ? (
          <p className={cn("text-body-sm", sent === "queued" ? "text-delivered" : "text-mute")}>
            {t(`i.paid.email.${sent}`)}
          </p>
        ) : null}
      </form>
      <div className="my-1 border-t border-rule" />
      <p className="text-body-sm text-body">
        {t("i.paid.getPaid")}{" "}
        <a href={href("/invoices")} className="font-semibold underline underline-offset-4">
          {t("i.paid.getPaidLink")}
        </a>
      </p>
    </Panel>
  )
}
