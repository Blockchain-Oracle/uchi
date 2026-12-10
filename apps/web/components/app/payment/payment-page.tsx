"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { PrivatePayment } from "@uchi/api"
import {
  NO_SCHEDULE_KINDS,
  SUPPORT_EMAIL,
  TAKE_IT_BACK_AFTER_MS,
  UCHI_CONTRACTS,
} from "@uchi/config"
import { t } from "@uchi/i18n"
import { ArrowLeft, BadgeCheck, CalendarClock, LifeBuoy, RefreshCw, Share2 } from "lucide-react"
import Link from "next/link"
import { type ReactNode, useEffect, useState } from "react"
import { AutoSetup } from "@/components/app/autopay/auto-setup"
import { planName } from "@/components/app/pay/spec"
import { useMe } from "@/components/app/providers"
import { PushOffer } from "@/components/app/push-offer"
import { Last4 } from "@/components/ui/bill-line"
import { BillerLogo, billerName } from "@/components/ui/biller"
import { Button, ButtonLink } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { Panel, Skeleton, StatusLine } from "@/components/ui/panel"
import { StatusPill } from "@/components/ui/status-pill"
import { ClockChip, Field, Progress, Tear } from "@/components/ui/stub"
import { useHref } from "@/lib/app/base"
import { ApiError, api, keys } from "@/lib/app/client"
import { billAmount, countdown, dateTime, usd } from "@/lib/app/format"
import { useLive } from "@/lib/app/live"
import { signHash, useMethodName } from "@/lib/app/passkey"
import { receiptUrl } from "@/lib/app/receipt-url"
import { RateSource } from "../rate-source"
import { Delivered } from "./secrets"
import { headline, isOpen, Timeline } from "./timeline"

const WAITING = new Set(["held", "sent", "taking_longer", "unresolved"])

export function PaymentPage({ id }: { id: string }) {
  const href = useHref()
  const qc = useQueryClient()
  const me = useMe().data
  const q = useQuery({ queryKey: keys.payment(id), queryFn: () => api.payment(id), retry: false })
  const p = q.data
  const live = useLive(
    me?.signedIn ? `payment=${encodeURIComponent(id)}` : null,
    (e) => {
      if (e.type !== "payment") return
      const old = qc.getQueryData<PrivatePayment>(keys.payment(id))
      if (!old || e.payment.version >= old.version)
        qc.setQueryData(keys.payment(id), e.payment as PrivatePayment)
    },
    {
      poll: () => q.refetch().then(() => undefined),
      done: p ? !isOpen(p) && p.status !== "delivered" : false,
    },
  )
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t0 = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t0)
  }, [])
  const method = useMethodName()

  if (q.isPending) return <PageSkeleton />
  if (q.isError || !p) {
    const signedOut = q.error instanceof ApiError && q.error.status === 401
    return (
      <Panel className="mt-6 text-center">
        <p className="font-display text-[20px] font-semibold">
          {signedOut ? t("condition.token-not-yours") : t("payment.notFound")}
        </p>
        <div className="mt-4 flex justify-center gap-3">
          {signedOut ? (
            <ButtonLink href={`${href("/sign-in")}?next=${encodeURIComponent(`/payments/${id}`)}`}>
              {t("condition.token-not-yours.fix")}
            </ButtonLink>
          ) : null}
          <ButtonLink href={href("/")} variant="secondary">
            {t("system.404.home")}
          </ButtonLink>
        </div>
      </Panel>
    )
  }

  const { line, sub } = headline(p, method)
  const deliverBy = p.deliverBy ? new Date(p.deliverBy).getTime() : null
  const waiting = WAITING.has(p.status)
  const mayTakeBack = waiting && deliverBy !== null && now > deliverBy + TAKE_IT_BACK_AFTER_MS
  const delivered = p.status === "delivered" || p.status === "delivered_after_refund"

  return (
    <div className="flex w-full flex-col gap-4">
      <header className="flex items-center gap-3">
        <Link
          href={href("/activity")}
          aria-label={t("app.back")}
          className="grid size-11 shrink-0 place-items-center rounded-full border border-rule bg-card transition-colors hover:bg-wash"
        >
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <p className="label text-mute">
          {t("receipt.title")} · {dateTime(p.createdAt)}
        </p>
      </header>

      <section aria-live="polite" className="rounded-xl border border-rule bg-card p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <StatusPill status={p.status} />
          {waiting && deliverBy && now < deliverBy ? (
            <ClockChip late={p.status === "taking_longer"}>
              {t("payment.clock", { left: countdown(deliverBy, now) })}
            </ClockChip>
          ) : null}
        </div>
        <p className="mt-4 font-display text-[26px] leading-[1.15] font-semibold tracking-[-0.035em] sm:text-[30px]">
          {line}
        </p>
        {sub ? <p className="mt-2 text-body-md text-mute">{sub}</p> : null}
        {p.autoTopupId ? (
          // a run says what started it, and leads back to it
          <Link
            href={`/autopay/${p.autoTopupId}`}
            className="mt-3 inline-flex items-center gap-1.5 text-body-sm font-semibold underline decoration-rule underline-offset-4 hover:decoration-ink"
          >
            <CalendarClock className="size-4" aria-hidden />
            {t("payment.fromAuto")}
          </Link>
        ) : null}
        {waiting ? <Progress status={p.status} /> : null}
        {p.settling ? (
          <div className="mt-3">
            <StatusLine>{t("payment.settling", { biller: billerName(p.serviceId) })}</StatusLine>
          </div>
        ) : null}
        {live.stale ? (
          <div className="mt-3 flex items-center gap-3 text-body-sm">
            <span>{t("payment.stale")}</span>
            <Button variant="quiet" size="sm" onClick={live.retry}>
              <RefreshCw className="size-3.5" aria-hidden />
              {t("app.retry")}
            </Button>
          </div>
        ) : null}
      </section>

      {delivered ? <Delivered p={p} /> : null}
      {mayTakeBack ? <TakeBack p={p} /> : null}

      <section className="overflow-hidden rounded-xl border border-rule bg-card">
        <div className="flex items-end justify-between gap-4 px-5 pt-5 sm:px-6 sm:pt-6">
          <div className="min-w-0">
            <p className="label text-mute">{t("receipt.brand")}</p>
            <p className="amount mt-3 font-display text-money-lg">
              {billAmount(p.kobo, p.serviceId)}
            </p>
            <p className="mt-2 text-sm text-mute">
              {t(p.status === "not_funded" ? "payment.unpaidLine" : "payment.paidLine", {
                biller: billerName(p.serviceId),
                last4: p.numberLast4,
                usd: usd(p.usd),
              })}
            </p>
          </div>
          <BillerLogo serviceId={p.serviceId} size="size-12" />
        </div>
        <Tear />
        <dl className="grid grid-cols-2 gap-x-4 gap-y-4 px-5 pb-5 sm:px-6 sm:pb-6">
          <Field label={t("payment.field.number")}>
            <Last4 n={p.numberLast4} className="block" />
          </Field>
          <Field
            label={t(p.status === "not_funded" ? "payment.field.price" : "payment.field.paid")}
            align="right"
          >
            <span className="amount block truncate">{usd(p.usd)}</span>
          </Field>
          {/* the third field: the checked name, else the plan; airtime has neither, so the date takes the row */}
          {p.verifiedName ? (
            <Field label={t("payment.field.name")}>
              <span className="flex items-center gap-1 truncate uppercase">
                {p.verifiedName}
                <BadgeCheck className="size-4 shrink-0 text-delivered" aria-hidden />
              </span>
            </Field>
          ) : p.plan ? (
            <Field label={t("payment.field.plan")}>
              <span className="block">{planName(p.plan)}</span>
            </Field>
          ) : null}
          <Field
            label={t("payment.field.date")}
            align={p.verifiedName || p.plan ? "right" : "left"}
            className={p.verifiedName || p.plan ? undefined : "col-span-2"}
          >
            <span className="block">{dateTime(p.createdAt)}</span>
          </Field>
          {p.verifiedName && p.plan ? (
            <Field label={t("payment.field.plan")} className="col-span-2">
              <span className="block">{planName(p.plan)}</span>
            </Field>
          ) : null}
        </dl>
      </section>

      <section className="rounded-xl border border-rule bg-card p-5 sm:p-6">
        <p className="label mb-5 text-mute">{t("payment.updates")}</p>
        <Timeline p={p} />
      </section>

      <Actions p={p} />
      <Details p={p} />
    </div>
  )
}

function TakeBack({ p }: { p: PrivatePayment }) {
  const [phase, setPhase] = useState<"idle" | "working" | "sent">("idle")
  const [note, setNote] = useState<string | null>(null)
  const method = useMethodName()
  return (
    <Panel className="border-ink/40">
      <h2 className="font-display text-section-title">{t("payment.takeBack.title")}</h2>
      <p className="mt-1 text-body-md text-mute">
        {t("payment.takeBack.body", { usd: usd(p.usd) })}
      </p>
      {phase === "sent" ? (
        <div className="mt-3">
          <StatusLine>{t("payment.takeBack.sent")}</StatusLine>
        </div>
      ) : (
        <Button
          size="lg"
          className="mt-4"
          busy={phase === "working"}
          disabled={phase === "working"}
          onClick={async () => {
            setNote(null)
            setPhase("working")
            const r = await api.reclaim(p.id).catch(() => null)
            if (r?.kind !== "ready") {
              setNote(r?.kind === "condition" ? r.id : "signature-cancelled")
              setPhase("idle")
              return
            }
            const s = await signHash(r)
            if (!s.ok) {
              void api.cancel(p.id).catch(() => undefined)
              setNote("signature-cancelled")
              setPhase("idle")
              return
            }
            // a lost answer is asked again with the same signed bytes: the server counts the first one only
            for (let i = 0; i < 3; i++) {
              if (await api.submit(p.id, s.value).catch(() => null)) break
              await new Promise((res) => setTimeout(res, 1_500))
            }
            setPhase("sent")
          }}
        >
          {phase === "working"
            ? t("payment.takeBack.waiting", { method })
            : t("payment.takeBack.button")}
        </Button>
      )}
      {note ? <ConditionLine id={note} className="mt-3" /> : null}
    </Panel>
  )
}

function Actions({ p }: { p: PrivatePayment }) {
  const href = useHref()
  const qc = useQueryClient()
  const saved = useQuery({ queryKey: keys.savedBills, queryFn: api.savedBills })
  const isSaved = saved.data?.bills.find(
    (b) => b.serviceId === p.serviceId && b.number === p.number,
  )
  const [label, setLabel] = useState(() => t(`payment.label.${p.kind}` as never))
  const [saving, setSaving] = useState(false)
  const [shared, setShared] = useState(false)
  const [helped, setHelped] = useState(false)
  const [auto, setAuto] = useState(false)
  const delivered = p.status === "delivered" || p.status === "delivered_after_refund"
  const again = new URLSearchParams({
    biller: p.serviceId,
    number: p.number,
    ...(p.variant === "postpaid" ? { variant: "postpaid" } : {}),
  })

  return (
    <div className="flex flex-col gap-4">
      {delivered && saved.isSuccess ? (
        isSaved ? (
          <Link
            href={href(`/bills/${isSaved.id}`)}
            className="flex w-fit items-center gap-2 text-body-sm text-mute hover:text-ink hover:underline"
          >
            <BadgeCheck className="size-4 text-delivered" aria-hidden />
            {t("payment.action.saved", { label: isSaved.label })}
          </Link>
        ) : (
          <Panel>
            <form
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
              onSubmit={async (e) => {
                e.preventDefault()
                setSaving(true)
                await api
                  .saveBill({
                    label: label.trim() || t(`payment.label.${p.kind}` as never),
                    kind: p.kind,
                    serviceId: p.serviceId,
                    number: p.number,
                    variant: p.variant,
                    verifiedName: p.verifiedName,
                  })
                  .catch(() => undefined)
                await qc.invalidateQueries({ queryKey: keys.savedBills })
                setSaving(false)
              }}
            >
              <label className="flex flex-1 flex-col gap-1.5">
                <span className="text-[15px] font-semibold">{t("payment.action.save")}</span>
                <span className="text-body-sm text-mute">{t("payment.action.saveLabel")}</span>
                <input
                  value={label}
                  maxLength={40}
                  onChange={(e) => setLabel(e.target.value)}
                  className="h-12 rounded-md border border-input bg-card px-4 outline-none focus:border-ink focus:ring-3 focus:ring-ink/15"
                />
              </label>
              <Button type="submit" variant="secondary" busy={saving} disabled={saving}>
                {t("payment.action.saveButton")}
              </Button>
            </form>
          </Panel>
        )
      ) : null}
      {delivered && isSaved && !NO_SCHEDULE_KINDS.includes(p.kind) && !p.autoTopupId ? (
        isSaved.badges?.autoTopupId ? (
          <Link
            href={href(`/autopay/${isSaved.badges.autoTopupId}`)}
            className="flex w-fit items-center gap-2 text-body-sm text-mute hover:text-ink hover:underline"
          >
            <CalendarClock className="size-4" aria-hidden />
            {t("payment.auto.on", { label: isSaved.label })}
          </Link>
        ) : (
          <Panel className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold">{t("payment.auto.title")}</p>
              <p className="text-body-sm text-pretty text-mute">
                {t("payment.auto.line", { label: isSaved.label })}
              </p>
            </div>
            <Button variant="secondary" onClick={() => setAuto(true)}>
              <CalendarClock className="size-4" aria-hidden />
              {t("payment.auto.cta")}
            </Button>
            <AutoSetup
              open={auto}
              onClose={() => setAuto(false)}
              bill={{
                id: isSaved.id,
                label: isSaved.label,
                kind: isSaved.kind,
                serviceId: isSaved.serviceId,
                last4: isSaved.number.slice(-4),
                verifiedName: isSaved.verifiedName,
              }}
              prefill={{ kobo: p.plan ? null : p.kobo }}
            />
          </Panel>
        )
      ) : null}
      {delivered ? <PushOffer what="delivery" /> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          onClick={async () => {
            const url = receiptUrl(p.slug)
            if (navigator.share) await navigator.share({ url }).catch(() => undefined)
            else {
              await navigator.clipboard.writeText(url).catch(() => undefined)
              setShared(true)
            }
          }}
        >
          <Share2 className="size-4" aria-hidden />
          {shared ? t("payment.action.shared") : t("payment.action.share")}
        </Button>
        {!isOpen(p) ? (
          <ButtonLink href={`${href(`/pay/${p.kind}`)}?${again}`} variant="secondary">
            {t("payment.action.again")}
          </ButtonLink>
        ) : null}
        <Button
          variant="quiet"
          onClick={async () => {
            const details = [
              `${billerName(p.serviceId)} •••• ${p.numberLast4}`,
              `${billAmount(p.kobo, p.serviceId)} · ${usd(p.usd)}`,
              `${t(`status.${p.status}`)} · ${dateTime(p.createdAt)}`,
              receiptUrl(p.slug),
              p.orderId,
            ].join("\n")
            await navigator.clipboard.writeText(details).catch(() => undefined)
            setHelped(true)
            window.location.href = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`${t("payment.action.help")} · ${p.slug}`)}&body=${encodeURIComponent(details)}`
          }}
        >
          <LifeBuoy className="size-4" aria-hidden />
          {t("payment.action.help")}
        </Button>
      </div>
      {helped ? (
        <p className="text-body-sm text-mute">
          {t("payment.action.helpCopied", { email: SUPPORT_EMAIL })}
        </p>
      ) : null}
    </div>
  )
}

function Details({ p }: { p: PrivatePayment }) {
  const rows: [string, ReactNode][] = [
    [t("payment.details.number"), p.number],
    [
      t("payment.details.rate"),
      <>
        {p.rate.text}
        {" · "}
        <RateSource source={p.rate.source} />
      </>,
    ],
    [t("payment.details.quoted"), dateTime(p.rate.at)],
    [t("payment.details.reference"), p.providerReference],
    [t("payment.details.proof"), p.proofHash],
    [t("payment.details.salt"), p.proofSalt],
    [t("payment.details.contract"), UCHI_CONTRACTS.billEscrow.address],
    [t("payment.details.id"), p.orderId],
  ]
  return (
    <details className="group rounded-xl border border-rule bg-card p-5 sm:p-6">
      <summary className="flex cursor-pointer list-none items-center justify-between font-display text-section-title">
        {t("payment.details")}
        <span aria-hidden className="text-mute transition-transform group-open:rotate-45">
          +
        </span>
      </summary>
      <dl className="mt-4 flex flex-col gap-3">
        {rows
          .filter((r) => !!r[1])
          .map(([k, v]) => (
            <div key={k}>
              <dt className="label text-mute">{k}</dt>
              <dd className="digits text-[13px] break-all">{v}</dd>
            </div>
          ))}
      </dl>
    </details>
  )
}

function PageSkeleton() {
  return (
    <div aria-busy className="flex w-full flex-col gap-4">
      <div className="flex flex-col gap-4">
        <Panel>
          <div className="flex gap-3">
            <Skeleton className="size-14 rounded-md" />
            <div className="flex-1">
              <Skeleton className="h-5 w-1/3" />
              <Skeleton className="mt-2 h-4 w-1/2" />
            </div>
          </div>
          <Skeleton className="mt-5 h-12 w-40" />
        </Panel>
        <Panel>
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="mt-3 h-4 w-1/2" />
        </Panel>
      </div>
      <Panel>
        {[0, 1, 2].map((i) => (
          <div key={i} className="mb-5 flex gap-4">
            <Skeleton className="size-8 rounded-full" />
            <Skeleton className="h-5 flex-1" />
          </div>
        ))}
      </Panel>
    </div>
  )
}
