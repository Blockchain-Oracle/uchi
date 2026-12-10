import type { InvoiceStateId } from "@uchi/api"
import { t } from "@uchi/i18n"
import { Ban, Check, ClockAlert, FilePen, ShieldAlert, Undo2 } from "lucide-react"
import { cn } from "@/lib/app/cn"

const TONE: Record<InvoiceStateId | "broken", string> = {
  draft: "border border-dashed border-input bg-transparent text-mute",
  open: "bg-wash text-ink",
  paying: "bg-wash text-ink",
  overdue: "bg-warning-surface text-warning",
  paid: "bg-delivered-surface text-delivered",
  cancelled: "bg-wash text-ink",
  refunded: "bg-refund-surface text-refund",
  broken: "bg-danger-surface text-danger",
}

const ICON = {
  draft: FilePen,
  overdue: ClockAlert,
  paid: Check,
  cancelled: Ban,
  refunded: Undo2,
  broken: ShieldAlert,
} as const

/** One pill per invoice state: icon or live dot plus word, never colour alone; green only once paid. */
export function InvoicePill({
  state,
  className,
  print = false,
}: {
  state: InvoiceStateId | "broken"
  className?: string
  /** On paper nothing moves: an unpaid invoice reads "To pay", without the live dot. */
  print?: boolean
}) {
  const unpaid = state === "open" || state === "paying"
  const live = unpaid && !print
  const Icon = live ? null : ICON[state as keyof typeof ICON]
  return (
    <span
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold whitespace-nowrap",
        TONE[state],
        className,
      )}
    >
      {live ? (
        <span aria-hidden className="relative flex size-1.5">
          <span className="absolute inset-0 animate-ping rounded-full bg-live opacity-70 motion-reduce:animate-none" />
          <span className="relative size-1.5 rounded-full bg-live" />
        </span>
      ) : Icon ? (
        <Icon className="size-3.5" strokeWidth={2.5} aria-hidden />
      ) : null}
      {print && unpaid ? t("invoice.state.toPay") : t(`invoice.state.${state}`)}
    </span>
  )
}
