"use client"
import { useQueryClient } from "@tanstack/react-query"
import type { Prepared, Preview } from "@uchi/api"
import { abroadOf, STARTER_USD } from "@uchi/config"
import { t } from "@uchi/i18n"
import {
  BadgeCheck,
  Fingerprint,
  FlaskConical,
  KeyRound,
  MessageSquareText,
  ScanFace,
  Send,
  ShieldCheck,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useRef, useState } from "react"
import { AddMoney } from "@/components/app/add-money"
import { useMe } from "@/components/app/providers"
import { BillerLogo, billerName } from "@/components/ui/biller"
import { Button } from "@/components/ui/button"
import { ConditionLine, fixLabel } from "@/components/ui/condition"
import { Skeleton, StatusLine } from "@/components/ui/panel"
import { TestNetworkChip } from "@/components/ui/qday"
import { Sheet } from "@/components/ui/sheet"
import { useHref } from "@/lib/app/base"
import { api, type BillAskBody, keys } from "@/lib/app/client"
import { billAmount, clock, countdown, phoneGroups, usd } from "@/lib/app/format"
import { createAccount, signHash, signIn, useMethodKind, useMethodName } from "@/lib/app/passkey"
import { AskSheet } from "../links/ask-sheet"
import { RateSource } from "../rate-source"
import { numberValues } from "./spec"

type Ready = Extract<Prepared, { kind: "ready" }>
type Phase =
  | "idle"
  | "creating"
  | "starter"
  | "confirm"
  | "preparing"
  | "signing"
  | "confirm-prepared"
  | "sending"
  | "done"
type Note = { id: string; values?: Record<string, string> }

const REPRICE_BEFORE_MS = 5_000
/** A prompt that fails this fast never showed: the browser wanted a press of its own (old Safari). */
const BLOCKED_PROMPT_MS = 350

export function Review({
  open,
  onClose,
  ask,
  summary,
  sms,
  linkId,
}: {
  open: boolean
  onClose: () => void
  ask: BillAskBody
  summary: { number: string; detail: string | null; name: string | null }
  sms: string | null
  /** Paying someone's pay link: the price and the payment come through the link (acceptance/S04.md). */
  linkId?: string
}) {
  const href = useHref()
  const router = useRouter()
  const qc = useQueryClient()
  const me = useMe().data
  const [preview, setPreview] = useState<Preview | null>(null)
  const [problem, setProblem] = useState<Note | null>(null)
  const [skew, setSkew] = useState(0)
  const [repricing, setRepricing] = useState(false)
  const [phase, setPhase] = useState<Phase>("idle")
  const [note, setNote] = useState<Note | null>(null)
  const [prepared, setPrepared] = useState<Ready | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [adding, setAdding] = useState(false)
  const [asking, setAsking] = useState(false)
  const madeHere = useRef(false)
  const askKey = JSON.stringify(ask)
  const busy = ["creating", "preparing", "signing", "sending", "done"].includes(phase)
  const method = useMethodName()
  const methodKind = useMethodKind()
  // Pay asks for the passkey: its glyph says so before the press
  const Glyph = methodKind === "iphone" ? ScanFace : methodKind === "mac" ? Fingerprint : KeyRound

  const price = useCallback(async () => {
    setRepricing(true)
    try {
      const r = linkId
        ? await api.linkPreview(linkId)
        : await api.quote(JSON.parse(askKey) as BillAskBody)
      if (r.kind === "preview") {
        setSkew(new Date(r.preview.serverNow).getTime() - Date.now())
        setPreview((old) => {
          if (old && old.usd !== r.preview.usd)
            setNote({ id: "price-moved", values: { total: usd(r.preview.usd) } })
          return r.preview
        })
        setProblem(null)
      } else {
        setProblem({ id: r.id, values: r.values })
      }
    } catch {
      setProblem({ id: "rate-unavailable" })
    } finally {
      setRepricing(false)
    }
  }, [askKey, linkId])

  useEffect(() => {
    if (!open) return
    setPreview(null)
    setNote(null)
    setPhase(madeHere.current ? "confirm" : "idle")
    void price()
  }, [open, price])

  useEffect(() => {
    if (!open) return
    const id = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(id)
  }, [open])

  // the price is held for 60 s on the server's clock and fetched again 5 s before it ends
  const endsAt = preview ? new Date(preview.expiresAt).getTime() - skew : 0
  useEffect(() => {
    if (!open || !preview || repricing || busy || phase === "confirm-prepared") return
    if (endsAt - now < REPRICE_BEFORE_MS) void price()
  }, [open, preview, repricing, busy, phase, endsAt, now, price])

  // after the account is made: wait for the starter dollars on chain, then one more press signs (D-S02-3)
  const balance = me?.signedIn && me.balance ? BigInt(me.balance) : 0n
  const need = preview ? BigInt(preview.usd) : 0n
  useEffect(() => {
    if (phase !== "starter" || !me?.signedIn) return
    if (me.starter === "empty") {
      setNote({ id: "starter-empty" })
      setPhase("idle")
    } else if (balance >= need && need > 0n) {
      setPhase("confirm")
    }
  }, [phase, me, balance, need])
  useEffect(() => {
    if (phase !== "starter") return
    const id = setInterval(() => void qc.invalidateQueries({ queryKey: keys.me }), 3_000)
    return () => clearInterval(id)
  }, [phase, qc])

  const back = () => setPhase(madeHere.current ? "confirm" : "idle")

  const onCondition = (c: Note) => {
    if (c.id === "quote-expired") {
      void price()
      back()
      return
    }
    if (c.id === "starter-pending") {
      setPhase("starter")
      return
    }
    setNote(c)
    back()
  }

  const sign = async (r: Ready, direct: boolean) => {
    setPhase("signing")
    const started = performance.now()
    const s = await signHash(r)
    if (!s.ok) {
      if (direct && s.reason === "cancelled" && performance.now() - started < BLOCKED_PROMPT_MS) {
        setPrepared(r)
        setPhase("confirm-prepared")
        return
      }
      void api.cancel(r.paymentId).catch(() => undefined)
      setPrepared(null)
      setNote({ id: s.reason === "unsupported" ? "passkeys-unsupported" : "signature-cancelled" })
      back()
      return
    }
    setPhase("sending")
    // a lost answer is asked again with the same signed bytes: the server counts the first one only
    let out: Awaited<ReturnType<typeof api.submit>> | null = null
    for (let i = 0; i < 3 && !out; i++) {
      out = await api.submit(r.paymentId, s.value).catch(() => null)
      if (!out) await new Promise((res) => setTimeout(res, 1_500))
    }
    if (out && out.kind === "condition" && "id" in out) {
      onCondition({ id: out.id, values: out.values })
      return
    }
    setPhase("done")
    void qc.invalidateQueries({ queryKey: keys.me })
    void qc.invalidateQueries({ queryKey: keys.payments })
    router.replace(href(`/payments/${r.paymentId}`))
  }

  const pay = async (direct: boolean) => {
    if (!preview) return
    setNote(null)
    setPhase("preparing")
    let r: Prepared
    try {
      r = linkId
        ? await api.linkPay(linkId, preview.previewId)
        : await api.prepare(preview.previewId)
    } catch {
      setNote({ id: "rate-unavailable" })
      back()
      return
    }
    if (r.kind === "price-moved") {
      setSkew(new Date(r.preview.serverNow).getTime() - Date.now())
      setPreview(r.preview)
      setNote({ id: "price-moved", values: { total: usd(r.preview.usd) } })
      back()
      return
    }
    if (r.kind === "condition") {
      onCondition({ id: r.id, values: r.values })
      return
    }
    await sign(r, direct)
  }

  const create = async () => {
    setNote(null)
    setPhase("creating")
    const r = await createAccount()
    if (!r.ok) {
      setNote({ id: r.reason === "unsupported" ? "passkeys-unsupported" : "signature-cancelled" })
      setPhase("idle")
      return
    }
    madeHere.current = true
    qc.setQueryData(keys.me, r.value)
    setPhase("starter")
  }

  const renew = async () => {
    const r = await signIn()
    if (r.ok) {
      qc.setQueryData(keys.me, r.value)
      setNote(null)
    }
  }

  const member = me?.signedIn === true
  const short = member && preview && balance < need && me.starter !== "pending"

  let primary: React.ReactNode = null
  if (!preview) primary = null
  else if (phase === "creating") primary = <Wide busy>{t("pay.review.waiting", { method })}</Wide>
  else if (phase === "starter") primary = <StatusLine>{t("pay.review.starter")}</StatusLine>
  else if (phase === "preparing") primary = <Wide busy>{t("pay.review.preparing")}</Wide>
  else if (phase === "signing") primary = <Wide busy>{t("pay.review.waiting", { method })}</Wide>
  else if (phase === "sending" || phase === "done")
    primary = <Wide busy>{t("pay.review.sending")}</Wide>
  else if (phase === "confirm-prepared" && prepared)
    primary = (
      <Wide onClick={() => void sign(prepared, false)}>{t("pay.review.confirm", { method })}</Wide>
    )
  else if (phase === "confirm")
    primary = (
      <div className="flex flex-col gap-2">
        <p className="text-body-sm text-mute">
          {t("pay.review.confirmNote", { balance: usd(me?.signedIn ? me.balance : null), method })}
        </p>
        <Wide onClick={() => void pay(false)}>{t("pay.review.confirm", { method })}</Wide>
      </div>
    )
  else if (!member)
    primary = (
      <div className="flex flex-col gap-2">
        <Wide onClick={() => void create()}>{t("pay.review.create", { method })}</Wide>
        <p className="text-body-sm text-mute text-pretty">
          {t("pay.review.createNote", { usd: usd(STARTER_USD) })}
        </p>
      </div>
    )
  else if (me.starter === "pending" && balance < need)
    primary = <StatusLine>{t("condition.starter-pending")}</StatusLine>
  else if (short)
    primary = (
      <div className="flex flex-col gap-2">
        <ConditionLine
          id="not-enough-dollars"
          values={{ balance: usd(balance), total: usd(need) }}
        />
        <Wide onClick={() => setAdding(true)}>{t("pay.review.addMoney")}</Wide>
      </div>
    )
  else
    primary = (
      <Wide onClick={() => void pay(true)}>
        <Glyph className="size-5" aria-hidden />
        {t("pay.review.pay", { usd: usd(preview.usd) })}
      </Wide>
    )

  const deliverAt = preview ? Date.now() + preview.deliverWindowS * 1000 : 0

  return (
    <>
      <Sheet open={open} onClose={onClose} title={t("pay.review.title")} locked={busy}>
        <div className="flex flex-col gap-5">
          <div className="overflow-hidden rounded-[22px] border border-rule">
            <div className="flex items-start gap-3 p-4">
              <BillerLogo serviceId={ask.serviceId} kind={ask.kind} size="size-12" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  <p className="digits font-semibold">{summary.number}</p>
                  {preview && !problem ? (
                    <span
                      aria-live="off"
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-paper px-2.5 py-1 font-mono text-[11px] tracking-[0.04em] text-ink"
                    >
                      <span aria-hidden className="size-1.5 rounded-full bg-live" />
                      {repricing ? "…" : t("pay.review.held", { time: countdown(endsAt, now) })}
                    </span>
                  ) : null}
                </div>
                <p className="text-body-sm text-pretty text-mute">
                  {billerName(ask.serviceId)}
                  {summary.detail ? ` · ${summary.detail}` : ""}
                </p>
                {summary.name ? (
                  <p className="mt-0.5 flex items-center gap-1 text-[14px] font-semibold uppercase">
                    {summary.name}
                    <BadgeCheck className="size-4 text-delivered" aria-hidden />
                  </p>
                ) : null}
              </div>
            </div>
            {preview && !problem ? (
              <>
                <dl className="flex flex-col gap-2.5 border-t border-dashed border-rule px-4 py-4 text-[14px]">
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-mute">{t("pay.review.bill")}</dt>
                    <dd className="amount font-semibold">
                      {billAmount(preview.kobo, ask.serviceId)}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="shrink-0 text-mute">{t("pay.review.rateLine")}</dt>
                    {/* the rate, then where and when it came from: two lines that never orphan a word */}
                    <dd className="amount text-right font-semibold">
                      {t("pay.review.rate", { rate: preview.rate.text })}
                      <span className="block text-[13px] font-normal text-mute">
                        <RateSource source={preview.rate.source} />
                        {" · "}
                        {clock(preview.rate.at)}
                      </span>
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-mute">{t("pay.review.fee")}</dt>
                    <dd className="amount font-semibold">{t("pay.review.free")}</dd>
                  </div>
                </dl>
                <div className="flex items-end justify-between gap-3 bg-muted px-4 py-4">
                  <div>
                    <p className="label text-mute">{t("pay.review.youPay")}</p>
                    <p className="amount mt-1 font-display text-[40px] leading-none font-semibold tracking-[-0.05em]">
                      {usd(preview.usd)}
                    </p>
                  </div>
                  <p className="amount pb-1 text-right text-[14px] font-semibold text-mute">
                    {billAmount(preview.kobo, ask.serviceId)}
                  </p>
                </div>
              </>
            ) : null}
          </div>

          {problem ? (
            <ConditionLine
              id={problem.id}
              values={{
                ...numberValues(ask.kind, ask.serviceId, ask.number, billerName, (k) =>
                  t(`pay.number.title.${k}`),
                ),
                ...problem.values,
              }}
              action={
                problem.id === "in-flight" && problem.values?.id ? (
                  <Link
                    href={href(`/payments/${problem.values.id}`)}
                    className="font-medium text-ink hover:underline"
                  >
                    {fixLabel("in-flight")}
                  </Link>
                ) : fixLabel(problem.id) ? (
                  <Button
                    variant="quiet"
                    size="sm"
                    onClick={() =>
                      problem.id === "below-minimum" ||
                      problem.id === "above-maximum" ||
                      problem.id === "over-payment-limit"
                        ? onClose()
                        : void price()
                    }
                  >
                    {fixLabel(problem.id, problem.values)}
                  </Button>
                ) : null
              }
            />
          ) : !preview ? (
            <div aria-busy className="flex flex-col gap-3">
              <Skeleton className="h-12 w-1/2" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          ) : (
            <>
              <p className="flex gap-2.5 text-[14px] text-body">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-delivered" aria-hidden />
                {t("pay.review.promise", { time: clock(deliverAt) })}
              </p>
              {/* Africa's Talking's test system has no mobile operator behind it, so it never confirms (10 Dec) */}
              {abroadOf(ask.serviceId)?.provider === "africastalking" ? (
                <p className="flex gap-2.5 text-[14px] text-mute">
                  <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden />
                  {t("pay.review.abroadTest", { time: clock(deliverAt) })}
                </p>
              ) : null}
              {sms ? (
                <p className="flex gap-2.5 text-[14px] text-mute">
                  <MessageSquareText className="mt-0.5 size-4 shrink-0" aria-hidden />
                  {t(
                    ask.kind === "electricity"
                      ? "pay.review.sms.token"
                      : ask.kind === "exam"
                        ? "pay.review.sms.pins"
                        : ask.serviceId === "showmax"
                          ? "pay.review.sms.voucher"
                          : "pay.review.sms",
                    { phone: phoneGroups(sms) },
                  )}
                </p>
              ) : null}
              <TestNetworkChip mark />
            </>
          )}

          {note ? (
            <ConditionLine
              id={note.id}
              values={note.values}
              action={
                note.id === "session-expired" ? (
                  <Button variant="quiet" size="sm" onClick={() => void renew()}>
                    {t("condition.session-expired.fix")}
                  </Button>
                ) : note.id === "starter-empty" ? (
                  <Button variant="quiet" size="sm" onClick={() => setAdding(true)}>
                    {t("condition.starter-empty.fix")}
                  </Button>
                ) : note.id === "in-flight" && note.values?.id ? (
                  <Link
                    href={href(`/payments/${note.values.id}`)}
                    className="font-medium text-ink hover:underline"
                  >
                    {fixLabel("in-flight")}
                  </Link>
                ) : null
              }
            />
          ) : null}
          {problem ? null : (
            // the main action stays on screen however tall the review gets (320 px phones)
            <div className="sticky bottom-0 -mx-5 -mb-5 flex flex-col gap-2 border-t border-rule bg-card px-5 pt-3 pb-5 lg:static lg:m-0 lg:border-0 lg:p-0">
              {primary}
              {busy || linkId ? null : (
                <Button variant="quiet" className="w-full" onClick={() => setAsking(true)}>
                  <Send className="size-4" aria-hidden />
                  {t("link.ask")}
                </Button>
              )}
            </div>
          )}
        </div>
      </Sheet>
      <AddMoney open={adding} onClose={() => setAdding(false)} />
      <AskSheet
        open={asking}
        onClose={() => setAsking(false)}
        ask={ask}
        name={summary.name}
        usdNow={preview?.usd ?? null}
        signedIn={me?.signedIn === true}
      />
    </>
  )
}

function Wide({
  children,
  busy,
  onClick,
}: {
  children: React.ReactNode
  busy?: boolean
  onClick?: () => void
}) {
  return (
    <Button size="lg" className="w-full" busy={busy} disabled={busy} onClick={onClick}>
      {children}
    </Button>
  )
}
