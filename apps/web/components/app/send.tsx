"use client"
import { useQueryClient } from "@tanstack/react-query"
import type { SendView } from "@uchi/api"
import { AEVUM_EXPLORER_URL } from "@uchi/config"
import { formatUsdNumber, parseUsd } from "@uchi/core"
import { t } from "@uchi/i18n"
import { ArrowUpRight, Check, ClipboardPaste } from "lucide-react"
import Link from "next/link"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { ConditionLine, fixLabel } from "@/components/ui/condition"
import { field } from "@/components/ui/field"
import { LiveDot } from "@/components/ui/panel"
import { Sheet } from "@/components/ui/sheet"
import { useHref } from "@/lib/app/base"
import { api, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { shortAddress, usd } from "@/lib/app/format"
import { signHash, useMethodName } from "@/lib/app/passkey"
import { useMe } from "./providers"

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
/** The server's refusals that are about the address: said under the To field, with its fix, like a wrong address. */
const ADDRESS_PROBLEMS = new Set([
  "send-address-invalid",
  "send-address-self",
  "send-address-stuck",
])

type Problem = { id: string; values: Record<string, string> } | "system" | "cancelled"

/**
 * Send (01-product.md § Balance): dollars out of the account to any address on Aevum, with one Face ID. Dollars
 * lead here, and tUSD8 is named, because the address may be a wallet that only knows the token.
 */
export function Send({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title={t("send.title")}>
      {/* a fresh form each time it opens */}
      {open ? <SendBody onClose={onClose} /> : null}
    </Sheet>
  )
}

function SendBody({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const me = useMe().data
  const method = useMethodName()
  const [to, setTo] = useState("")
  const [typed, setTyped] = useState("")
  const [all, setAll] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [sent, setSent] = useState<SendView | null>(null)
  const [tried, setTried] = useState(false)
  const toRef = useRef<HTMLTextAreaElement>(null)
  const href = useHref()
  const canPaste = typeof navigator !== "undefined" && "clipboard" in navigator

  if (!me?.signedIn) return <p className="text-body-md">{t("send.none")}</p>
  const balance = BigInt(me.balance ?? me.lastBalance ?? "0")
  // All sends the exact balance, never a rounded cent, so nothing is left behind
  const amount = all ? balance : (parseUsd(typed) ?? 0n)
  const address = to.trim()
  const badAddress = address.length > 0 && !ADDRESS.test(address)
  // said once the address is whole or Send was pressed, never while it is still being typed
  const showBad = badAddress && (tried || address.length >= 42)
  const missing = !address ? "send.missing.to" : amount <= 0n ? "send.missing.amount" : null
  // the server's answer was about what the form held then: any change makes it stale
  const addressProblem =
    problem && typeof problem === "object" && ADDRESS_PROBLEMS.has(problem.id) ? problem : null
  const fieldProblem = showBad ? { id: "send-address-invalid", values: {} } : addressProblem

  function setAddress(v: string) {
    // an address has no spaces or line breaks: a pasted one often carries them
    setTo(v.replace(/\s+/g, ""))
    setProblem(null)
  }

  async function paste() {
    const text = await navigator.clipboard.readText().catch(() => "")
    if (text.trim()) return setAddress(text)
    // the browser refused to read the clipboard (or it holds no text): the field is ready for a long-press or ⌘V
    toRef.current?.focus()
  }

  function checkAddress() {
    toRef.current?.focus()
    toRef.current?.select()
  }

  async function send(e: React.FormEvent) {
    e.preventDefault()
    setTried(true)
    if (missing || badAddress) return
    setBusy(true)
    setProblem(null)
    const prepared = await api.sendPrepare(address, amount.toString()).catch(() => null)
    if (!prepared) return done("system")
    if (prepared.kind === "condition") return done({ id: prepared.id, values: prepared.values })
    const s = await signHash(prepared)
    if (!s.ok) {
      void api.sendCancel(prepared.userOpHash).catch(() => undefined)
      return done(s.reason === "cancelled" ? "cancelled" : "system")
    }
    const out = await api.sendSubmit(prepared.userOpHash, s.value).catch(() => null)
    if (out?.kind === "sent") {
      setSent(out.send)
      setBusy(false)
      void qc.invalidateQueries({ queryKey: keys.me })
      return
    }
    if (out?.kind === "condition") return done({ id: out.id, values: out.values })
    done("system")
  }

  function done(p: Problem) {
    setBusy(false)
    setProblem(p)
  }

  if (sent) return <Sent first={sent} onDone={onClose} />

  return (
    <form onSubmit={(e) => void send(e)} className="flex flex-col gap-5" noValidate>
      <p className="text-body-sm text-mute">{t("send.have", { usd: usd(balance.toString()) })}</p>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-3">
          <label htmlFor="send-to" className="text-[14px] font-semibold">
            {t("send.to")}
          </label>
          {canPaste ? (
            <button
              type="button"
              onClick={() => void paste()}
              className="-my-2 flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-ink hover:bg-wash"
            >
              <ClipboardPaste className="size-4" aria-hidden />
              {t("send.paste")}
            </button>
          ) : null}
        </div>
        {/* two lines in mono: the whole address is always in view, since this is where it's checked */}
        <textarea
          id="send-to"
          ref={toRef}
          rows={2}
          className={cn(
            // the field's look without its one-line height
            field.replace("h-14 ", ""),
            "digits w-full resize-none py-3 text-[15px] leading-[1.45] break-all aria-invalid:border-danger",
          )}
          value={to}
          onChange={(e) => setAddress(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              e.currentTarget.form?.requestSubmit()
            }
          }}
          placeholder={t("send.toHint")}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-invalid={fieldProblem !== null}
        />
        {fieldProblem ? (
          <ConditionLine
            id={fieldProblem.id}
            values={fieldProblem.values}
            field
            action={
              <button
                type="button"
                onClick={checkAddress}
                className="font-semibold text-ink underline underline-offset-4"
              >
                {fixLabel(fieldProblem.id)}
              </button>
            }
          />
        ) : null}
      </div>
      <label className="flex flex-col gap-1.5">
        <span className="text-[14px] font-semibold">{t("send.amount")}</span>
        <div className="relative">
          <span
            aria-hidden
            className="amount pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-[16px] text-mute"
          >
            $
          </span>
          <input
            className={`${field} amount w-full pl-8`}
            value={all ? formatUsdNumber(balance) : typed}
            onChange={(e) => {
              setAll(false)
              setTyped(e.target.value)
              setProblem(null)
            }}
            placeholder="0.00"
            inputMode="decimal"
            autoComplete="off"
          />
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              setAll(true)
              setProblem(null)
            }}
            aria-pressed={all}
            disabled={balance === 0n}
            className="h-9 rounded-full border border-rule bg-card px-3.5 text-sm font-semibold aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-on-ink disabled:text-mute"
          >
            {t("send.all", { usd: usd(balance.toString()) })}
          </button>
        </div>
      </label>
      <p className="rounded-lg bg-wash px-4 py-3 text-body-sm text-pretty">{t("send.network")}</p>
      {problem === "system" ? (
        <p role="status" className="text-body-sm">
          {t("system.error.title")}
        </p>
      ) : problem === "cancelled" ? (
        <p role="status" className="text-body-sm text-mute">
          {t("send.cancelled")}
        </p>
      ) : problem && !addressProblem ? (
        <ConditionLine
          id={problem.id}
          values={problem.values}
          action={
            problem.id === "payment-in-flight" && problem.values?.id ? (
              <Link
                href={href(`/payments/${problem.values.id}`)}
                onClick={onClose}
                className="font-semibold text-ink underline underline-offset-4"
              >
                {fixLabel(problem.id)}
              </Link>
            ) : null
          }
        />
      ) : null}
      <div className="flex flex-col gap-2">
        <Button
          type="submit"
          size="lg"
          busy={busy}
          aria-busy={busy}
          // a wrong address keeps the button live: pressing it is what shows why it can't go yet
          disabled={missing !== null}
        >
          {amount > 0n
            ? t("send.button", { usd: usd(amount.toString()), method })
            : t("send.buttonEmpty", { method })}
        </Button>
        {missing ? <p className="text-center text-body-sm text-mute">{t(missing)}</p> : null}
      </div>
    </form>
  )
}

/** After Face ID: on its way, then sent with its transaction on Aevum (followed every 1.5 s). */
function Sent({ first, onDone }: { first: SendView; onDone: () => void }) {
  const qc = useQueryClient()
  const href = useHref()
  const [s, setS] = useState(first)
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: keys.me })
    void qc.invalidateQueries({ queryKey: keys.sends })
  }
  useEffect(() => {
    if (s.status !== "sending") return
    const id = setInterval(async () => {
      const next = await api.sendStatus(s.hash).catch(() => null)
      if (next && next.status !== "sending") {
        setS(next)
        refresh()
      }
    }, 1_500)
    return () => clearInterval(id)
  }, [s.status, s.hash])
  // a send that came back already sent: the balance read before it was mined is read again once the chain has it
  useEffect(() => {
    const id = setTimeout(refresh, 1_500)
    return () => clearTimeout(id)
  }, [])

  const failed = s.status === "failed"
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-4">
        <span
          className={`grid size-12 shrink-0 place-items-center rounded-full ${s.status === "sent" ? "bg-delivered text-white" : "bg-wash text-ink"}`}
        >
          {s.status === "sent" ? (
            <Check className="size-6" aria-hidden />
          ) : (
            <ArrowUpRight className="size-6" aria-hidden />
          )}
        </span>
        <div className="min-w-0">
          <p className="amount font-display text-[28px] leading-tight font-semibold">
            {failed
              ? usd(s.amount)
              : s.status === "sent"
                ? t("send.sent", { usd: usd(s.amount) })
                : t("send.sending", { usd: usd(s.amount) })}
          </p>
          <p className="text-body-sm text-mute">
            {t("send.sentTo")} <span className="digits">{shortAddress(s.to)}</span>
          </p>
        </div>
      </div>
      {failed ? (
        <p role="status" className="text-body-sm">
          {t("send.failed")}
        </p>
      ) : s.status === "sending" ? (
        <p role="status" className="flex items-center gap-2 text-body-sm text-mute">
          <LiveDot />
          {t("send.onTheWay")}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-body-sm font-semibold">
          {s.tx ? (
            <a
              href={`${AEVUM_EXPLORER_URL}/tx/${s.tx}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 underline-offset-4 hover:underline"
            >
              {t("send.view")}
              <ArrowUpRight className="size-4" aria-hidden />
            </a>
          ) : null}
          <Link
            href={href("/activity")}
            onClick={onDone}
            className="text-mute underline-offset-4 hover:text-ink hover:underline"
          >
            {t("send.seeActivity")}
          </Link>
        </div>
      )}
      <Button
        size="lg"
        variant={s.status === "sent" ? "primary" : "secondary"}
        onClick={() => {
          refresh()
          onDone()
        }}
      >
        {t("send.done")}
      </Button>
    </div>
  )
}
