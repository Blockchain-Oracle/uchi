import type { PaymentStatus } from "@uchi/core"
import { t } from "@uchi/i18n"
import { Check, Clock3, Hourglass, RotateCcw, Search, ShieldCheck, Undo2, X } from "lucide-react"
import { cn } from "@/lib/app/cn"

type Tone = "held" | "wait" | "back" | "fail" | "done"

/** Green only for delivered, blue only for money back (DESIGN.md § Colors). */
const TONE: Record<Tone, string> = {
  held: "bg-wash text-ink",
  wait: "bg-warning-surface text-warning",
  back: "bg-refund-surface text-refund",
  fail: "bg-danger-surface text-danger",
  done: "bg-delivered-surface text-delivered",
}

const OF: Record<PaymentStatus, { tone: Tone; Icon: typeof Check; live?: boolean }> = {
  signing: { tone: "held", Icon: ShieldCheck, live: true },
  not_funded: { tone: "fail", Icon: X },
  held: { tone: "held", Icon: ShieldCheck, live: true },
  sent: { tone: "held", Icon: Clock3, live: true },
  taking_longer: { tone: "wait", Icon: Hourglass },
  unresolved: { tone: "wait", Icon: Search },
  delivered: { tone: "done", Icon: Check },
  refunding: { tone: "back", Icon: RotateCcw, live: true },
  refunded: { tone: "back", Icon: Undo2 },
  reclaimed: { tone: "back", Icon: Undo2 },
  delivered_after_refund: { tone: "done", Icon: Check },
}

/** One pill per payment state: icon plus word, never colour alone; a live state carries the orange dot. */
export function StatusPill({ status, className }: { status: PaymentStatus; className?: string }) {
  const { tone, Icon, live } = OF[status]
  return (
    <span
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-full pr-3 pl-2.5 text-[13px] font-semibold whitespace-nowrap",
        TONE[tone],
        className,
      )}
    >
      {live ? (
        <span aria-hidden className="relative flex size-1.5">
          <span className="absolute inset-0 animate-ping rounded-full bg-live opacity-70 motion-reduce:animate-none" />
          <span className="relative size-1.5 rounded-full bg-live" />
        </span>
      ) : null}
      <Icon className="size-3.5" strokeWidth={2.5} aria-hidden />
      {t(`status.${status}`)}
    </span>
  )
}
