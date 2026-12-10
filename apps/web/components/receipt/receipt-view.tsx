"use client"
import type { PublicPayment } from "@uchi/api"
import {
  AEVUM_EXPLORER_URL,
  SUPPORT_EMAIL,
  TAKE_IT_BACK_AFTER_MS,
  UCHI_CONTRACTS,
} from "@uchi/config"
import { t } from "@uchi/i18n"
import { BadgeCheck, ExternalLink, LifeBuoy, Printer, RefreshCw } from "lucide-react"
import { useEffect, useState } from "react"
import { planName } from "@/components/app/pay/spec"
import { headline, isOpen, Timeline } from "@/components/app/payment/timeline"
import { Last4 } from "@/components/ui/bill-line"
import { BillerLogo, billerName } from "@/components/ui/biller"
import { Button, ButtonLink } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { CopyButton } from "@/components/ui/copy"
import { StatusLine } from "@/components/ui/panel"
import { TestNetworkChip } from "@/components/ui/qday"
import { StatusPill } from "@/components/ui/status-pill"
import { ClockChip, Field, Progress, Tear } from "@/components/ui/stub"
import { api } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { billAmount, countdown, dateTime, usd } from "@/lib/app/format"
import { useHydrated } from "@/lib/app/hydrated"
import { useLive } from "@/lib/app/live"

const WAITING = new Set(["held", "sent", "taking_longer", "unresolved"])

/**
 * The public receipt (`/r/<slug>`): what anyone with the link may see. No token, no name or address, no full number.
 * Live while the bill is open; once the deadline has passed by a minute, anyone here can send the money back to the
 * payer (it can only go to them).
 */
export function ReceiptView({ initial, appBase }: { initial: PublicPayment; appBase: string }) {
  const [p, setP] = useState(initial)
  // times are in the viewer's clock: shown once the page is in their browser (the server runs on UTC)
  const hydrated = useHydrated()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const live = useLive(
    `receipt=${encodeURIComponent(p.slug)}`,
    (e) => {
      if (e.type === "payment")
        setP((old) => (e.payment.version >= old.version ? (e.payment as PublicPayment) : old))
    },
    {
      poll: async () => {
        const next = await api.receipt(p.slug)
        setP((old) => (next.version >= old.version ? next : old))
      },
      done: !isOpen(p) && p.status !== "delivered",
    },
  )

  const { line, sub } = headline(p, "Face ID", hydrated)
  const deliverBy = p.deliverBy ? new Date(p.deliverBy).getTime() : null
  const waiting = WAITING.has(p.status)
  const late = waiting && deliverBy !== null && now > deliverBy + TAKE_IT_BACK_AFTER_MS
  const delivered = p.status === "delivered" || p.status === "delivered_after_refund"

  return (
    <article className="flex flex-col gap-4">
      <section aria-live="polite" className="rounded-xl border border-rule bg-card p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <StatusPill status={p.status} />
          {hydrated && waiting && deliverBy && now < deliverBy ? (
            <ClockChip late={p.status === "taking_longer"}>
              {t("payment.clock", { left: countdown(deliverBy, now) })}
            </ClockChip>
          ) : null}
        </div>
        <p
          className={cn(
            "mt-4 font-display text-[26px] leading-[1.15] font-semibold tracking-[-0.035em] text-balance sm:text-[30px]",
            delivered && "text-delivered",
          )}
        >
          {line}
        </p>
        {sub ? (
          <p className={cn("mt-2 text-body-md text-mute text-pretty", !hydrated && "invisible")}>
            {sub}
          </p>
        ) : null}
        {waiting ? <Progress status={p.status} /> : null}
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

      {late ? <PublicTakeBack p={p} /> : null}

      <ReceiptStub p={p} />

      <section className="rounded-xl border border-rule bg-card p-5 sm:p-6 print:break-inside-avoid">
        <p className="label mb-5 text-mute">{t("payment.updates")}</p>
        <Timeline p={p} />
      </section>

      {p.proofHash ? (
        <section className="rounded-xl border border-rule bg-card p-5 sm:p-6 print:break-inside-avoid">
          <p className="label text-mute">{t("receipt.proof")}</p>
          <dl className="mt-4 flex flex-col gap-3">
            <Mono k={t("payment.details.proof")} v={p.proofHash} />
            {p.proofSalt ? <Mono k={t("payment.details.salt")} v={p.proofSalt} /> : null}
          </dl>
          <details className="group mt-4">
            <summary className="cursor-pointer text-body-sm font-semibold text-ink underline-offset-4 hover:underline">
              {t("receipt.howToCheck")}
            </summary>
            <p className="mt-2 text-body-sm text-mute text-pretty">
              {t("receipt.howToCheck.body")}
            </p>
          </details>
        </section>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <TestNetworkChip mark />
        <div className="flex flex-wrap gap-2">
          {/* support gets the receipt's slug and nothing else (D-S04-10) */}
          <a
            href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`${t("payment.action.help")} · ${p.slug}`)}&body=${encodeURIComponent(t("receipt.help.body", { slug: p.slug }))}`}
            className="relative inline-flex h-9 items-center gap-2 rounded-full border border-rule bg-card px-4 text-[14px] font-semibold tracking-[-0.011em] text-ink hover:bg-paper pointer-coarse:after:absolute pointer-coarse:after:-inset-y-1 pointer-coarse:after:inset-x-0"
          >
            <LifeBuoy className="size-4" aria-hidden />
            {t("payment.action.help")}
          </a>
          <Button variant="secondary" size="sm" onClick={() => window.print()}>
            <Printer className="size-4" aria-hidden />
            {t("receipt.print")}
          </Button>
          <ButtonLink variant="primary" size="sm" href={`${appBase}/payments/${p.id}`}>
            {t("receipt.mine")}
          </ButtonLink>
        </div>
      </div>
      <p className="text-body-sm text-mute">{t("receipt.testNetwork")}</p>
    </article>
  )
}

/** The paper stub: the naira paid, the biller's logo, a tear, then the facts (number, dollars, name, date, rate). */
export function ReceiptStub({ p }: { p: PublicPayment }) {
  const hydrated = useHydrated()
  return (
    <section className="overflow-hidden rounded-xl border border-rule bg-card print:break-inside-avoid">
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
        <BillerLogo serviceId={p.serviceId} kind={p.kind} size="size-12" />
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
        {p.nameChecked ? (
          <Field label={t("payment.field.name")}>
            <span className="flex items-center gap-1">
              <BadgeCheck className="size-4 shrink-0 text-delivered" aria-hidden />
              {t("receipt.nameCheckedShort")}
            </span>
          </Field>
        ) : p.plan ? (
          <Field label={t("payment.field.plan")}>
            <span className="block">{planName(p.plan)}</span>
          </Field>
        ) : null}
        <Field
          label={t("payment.field.date")}
          align={p.nameChecked || p.plan ? "right" : "left"}
          className={p.nameChecked || p.plan ? undefined : "col-span-2"}
        >
          <span className="block">{hydrated ? dateTime(p.createdAt) : "—"}</span>
        </Field>
        {p.nameChecked && p.plan ? (
          <Field label={t("payment.field.plan")} className="col-span-2">
            <span className="block">{planName(p.plan)}</span>
          </Field>
        ) : null}
        <Field label={t("receipt.rate")} className="col-span-2">
          <span className="amount block">
            {p.rate.text}{" "}
            <span className="font-normal text-mute">· {hydrated ? dateTime(p.rate.at) : "—"}</span>
          </span>
        </Field>
      </dl>
    </section>
  )
}

function Mono({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="label text-mute">{k}</dt>
      <dd className="flex items-start gap-2">
        <span className="digits mt-1 min-w-0 flex-1 text-[13px] break-all">{v}</span>
        <CopyButton text={v} compact className="print:hidden" />
      </dd>
    </div>
  )
}

function PublicTakeBack({ p }: { p: PublicPayment }) {
  const [state, setState] = useState<"idle" | "working" | "started">("idle")
  const [note, setNote] = useState<{ id: string; values?: Record<string, string> } | null>(null)
  return (
    <section className="rounded-xl border border-ink/40 bg-card p-5 sm:p-6 print:hidden">
      <h2 className="font-display text-section-title">{t("receipt.takeBack.title")}</h2>
      <p className="mt-1 text-body-md text-mute">{t("receipt.takeBack.body")}</p>
      {state === "started" ? (
        <div className="mt-3">
          <StatusLine>{t("receipt.takeBack.started")}</StatusLine>
        </div>
      ) : (
        <Button
          size="lg"
          className="mt-4"
          busy={state === "working"}
          disabled={state === "working"}
          onClick={async () => {
            setNote(null)
            setState("working")
            const r = await api.receiptReclaim(p.slug).catch(() => null)
            if (r && r.kind === "started") setState("started")
            else {
              setNote(
                r && r.kind === "condition"
                  ? { id: r.id, values: r.values }
                  : { id: "rate-unavailable" },
              )
              setState("idle")
            }
          }}
        >
          {t("receipt.takeBack.button")}
        </Button>
      )}
      {note ? <ConditionLine id={note.id} values={note.values} className="mt-3" /> : null}
      <details className="mt-4">
        <summary className="cursor-pointer text-body-sm font-semibold text-ink underline-offset-4 hover:underline">
          {t("receipt.diy")}
        </summary>
        <p className="mt-2 text-body-sm text-mute">
          {t("receipt.diy.body", { fn: "refundExpired(bytes32)" })}
        </p>
        <div className="mt-2 flex items-start gap-2 rounded-md border border-rule bg-paper p-3">
          <span className="digits min-w-0 flex-1 text-[13px] break-all">{p.orderId}</span>
          <CopyButton text={p.orderId} compact />
        </div>
        <a
          href={`${AEVUM_EXPLORER_URL}/address/${UCHI_CONTRACTS.billEscrow.address}`}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-flex items-center gap-1 text-body-sm font-medium text-ink hover:underline"
        >
          {t("payment.details.contract")}
          <ExternalLink className="size-3.5" aria-hidden />
          <span className="sr-only">{t("app.newTab")}</span>
        </a>
      </details>
    </section>
  )
}
