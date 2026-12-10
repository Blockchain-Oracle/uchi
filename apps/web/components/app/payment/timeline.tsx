import type { PublicPayment } from "@uchi/api"
import { AEVUM_EXPLORER_URL } from "@uchi/config"
import { t, tMaybe } from "@uchi/i18n"
import { ArrowUpRight, Check, Undo2, X } from "lucide-react"
import { billerName } from "@/components/ui/biller"
import { cn } from "@/lib/app/cn"
import { clock, usd } from "@/lib/app/format"
import { useHydrated } from "@/lib/app/hydrated"

type Step = {
  label: string
  at: string | null
  tx: string | null
  state: "done" | "live" | "wait" | "fail" | "back"
}

const OPEN = new Set(["held", "sent", "taking_longer", "unresolved"])

/** Always three steps: Held → Sent to the biller → Delivered (or Couldn't deliver → Refunded), each with its time and link. */
export function stepsOf(p: PublicPayment): Step[] {
  const biller = billerName(p.serviceId)
  const held: Step = {
    label: t("payment.step.held"),
    at: p.held.at,
    tx: p.held.tx,
    // a payment that was never funded never held anything, whatever the record says
    state:
      p.status === "not_funded"
        ? "wait"
        : p.held.at
          ? "done"
          : p.status === "signing"
            ? "live"
            : "wait",
  }
  const sentLive =
    p.status === "held" ||
    p.status === "sent" ||
    p.status === "taking_longer" ||
    p.status === "unresolved"
  const sent: Step = {
    label: t("payment.step.sent", { biller }),
    at: p.sent.at,
    tx: null,
    state:
      p.status === "held" ? "live" : p.sent.at ? (OPEN.has(p.status) ? "live" : "done") : "wait",
  }
  if (sentLive && p.status !== "held") sent.state = "live"
  if (p.status === "refunding" || p.status === "refunded") {
    return [
      held,
      { ...sent, label: t("payment.step.failed"), state: "fail" },
      {
        label: t("payment.step.refunded"),
        at: p.refunded.at,
        tx: p.refunded.tx,
        state: p.status === "refunded" ? "back" : "live",
      },
    ]
  }
  if (p.status === "reclaimed") {
    return [
      held,
      { ...sent, state: p.sent.at ? "done" : "wait" },
      { label: t("payment.step.reclaimed"), at: p.reclaimed.at, tx: p.reclaimed.tx, state: "back" },
    ]
  }
  if (p.status === "delivered_after_refund") {
    const back = p.reclaimed.tx
      ? { label: t("payment.step.reclaimed"), at: p.reclaimed.at, tx: p.reclaimed.tx }
      : { label: t("payment.step.refunded"), at: p.refunded.at, tx: p.refunded.tx }
    return [
      held,
      { ...back, state: "back" },
      { label: t("payment.step.lateDelivery"), at: p.delivered.at, tx: null, state: "done" },
    ]
  }
  const delivered: Step = {
    label: t("payment.step.delivered"),
    at: p.delivered.at,
    tx: p.delivered.tx,
    state: p.status === "delivered" ? "done" : "wait",
  }
  return [held, { ...sent, state: p.status === "delivered" ? "done" : sent.state }, delivered]
}

export function Timeline({ p }: { p: PublicPayment }) {
  const hydrated = useHydrated()
  const steps = stepsOf(p)
  return (
    <ol className="flex flex-col">
      {steps.map((s, i) => (
        <li key={s.label} className="relative flex gap-4 pb-6 last:pb-0">
          {i < steps.length - 1 ? (
            <span
              aria-hidden
              className={cn(
                "absolute top-8 bottom-0 left-[15px] w-0.5 rounded-full",
                s.state === "done" ? "bg-ink" : s.state === "back" ? "bg-refund/40" : "bg-rule",
              )}
            />
          ) : null}
          <Dot state={s.state} />
          <div className="min-w-0 flex-1 pt-1">
            <p
              className={cn(
                "text-[15px] font-semibold",
                s.state === "wait" && "font-medium text-mute",
              )}
            >
              {s.label}
            </p>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-body-sm text-mute">
              {s.at ? (
                <span className="font-mono text-[12px] tabular-nums">
                  {hydrated ? clock(s.at) : "—"}
                </span>
              ) : s.state === "wait" ? (
                <span>{t("payment.step.waiting")}</span>
              ) : null}
              {s.tx ? (
                <a
                  href={`${AEVUM_EXPLORER_URL}/tx/${s.tx}`}
                  target="_blank"
                  rel="noreferrer"
                  className="hit-44 inline-flex items-center gap-0.5 text-[13px] font-semibold text-ink underline-offset-4 hover:underline"
                >
                  {t("payment.step.link")}
                  <ArrowUpRight className="size-3.5" aria-hidden />
                  <span className="sr-only">{t("app.newTab")}</span>
                </a>
              ) : null}
            </p>
          </div>
        </li>
      ))}
    </ol>
  )
}

function Dot({ state }: { state: Step["state"] }) {
  const base = "relative z-10 grid size-8 shrink-0 place-items-center rounded-full"
  if (state === "done")
    return (
      <span className={cn(base, "bg-ink text-on-ink")}>
        <Check className="size-4" strokeWidth={3} aria-hidden />
      </span>
    )
  if (state === "back")
    return (
      <span className={cn(base, "bg-refund-surface text-refund")}>
        <Undo2 className="size-4" strokeWidth={2.5} aria-hidden />
      </span>
    )
  if (state === "fail")
    return (
      <span className={cn(base, "bg-danger-surface text-danger")}>
        <X className="size-4" strokeWidth={3} aria-hidden />
      </span>
    )
  if (state === "live")
    return (
      <span className={cn(base, "bg-card ring-1 ring-rule")}>
        <span className="absolute inset-1.5 animate-ping rounded-full bg-live/40 motion-reduce:animate-none" />
        <span className="size-2.5 rounded-full bg-live" />
      </span>
    )
  return (
    <span className={cn(base, "bg-card ring-1 ring-rule")}>
      <span className="size-2 rounded-full bg-rule" />
    </span>
  )
}

/** The big line and the one under it (the in-flight reference's status line), from the state. */
export function headline(
  p: PublicPayment,
  method: string,
  hydrated = true,
): { line: string; sub: string | null } {
  const biller = billerName(p.serviceId)
  const usdText = usd(p.usd)
  // the viewer's clock, which a page rendered on the server can't know yet (`useHydrated`)
  const time = p.deliverBy && hydrated ? clock(p.deliverBy) : "—"
  switch (p.status) {
    case "signing":
      // signed already: Aevum is including it, nothing is asked of the person
      return p.signed
        ? { line: t("payment.line.signed"), sub: t("payment.sub.signed") }
        : { line: t("payment.line.signing", { method }), sub: null }
    case "not_funded":
      return { line: t("payment.line.not_funded"), sub: t("payment.sub.not_funded") }
    case "held":
      return { line: t("payment.line.held"), sub: t("payment.sub.held", { usd: usdText }) }
    case "sent":
      return { line: t("payment.line.sent", { biller }), sub: t("payment.sub.sent", { time }) }
    case "taking_longer":
      return {
        line: t("payment.line.taking_longer", { biller }),
        sub: t("payment.sub.taking_longer", { time }),
      }
    case "unresolved":
      return {
        line: t("payment.line.unresolved", { biller }),
        sub: t("payment.sub.unresolved", { time }),
      }
    case "delivered":
      return { line: t("payment.line.delivered"), sub: null }
    case "refunding":
      return {
        line: t("payment.line.refunding", { biller }),
        sub: t("payment.sub.refunding", { usd: usdText }),
      }
    case "refunded":
      return {
        line: t("payment.line.refunded", { usd: usdText }),
        sub: p.refunded.reason ? (tMaybe(`payment.reason.${p.refunded.reason}`) ?? null) : null,
      }
    case "reclaimed":
      return { line: t("payment.line.reclaimed", { usd: usdText }), sub: null }
    case "delivered_after_refund":
      return {
        line: t("payment.line.delivered_after_refund", { biller }),
        sub: t("payment.sub.delivered_after_refund"),
      }
  }
}

export const isOpen = (p: PublicPayment) =>
  OPEN.has(p.status) || p.status === "signing" || p.status === "refunding"
