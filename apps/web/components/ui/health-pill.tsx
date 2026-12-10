import { t } from "@uchi/i18n"
import type { BillerState } from "@uchi/services"
import { Check, CircleSlash, Hourglass, Moon, TriangleAlert } from "lucide-react"
import { cn } from "@/lib/app/cn"

/** The words, icon and tone of a biller's state (DESIGN.md § S07 pages): never colour alone. */
const STATE = {
  up: { tone: "bg-delivered-surface text-delivered", Icon: Check },
  slow: { tone: "bg-warning-surface text-warning", Icon: Hourglass },
  down: { tone: "bg-danger-surface text-danger", Icon: TriangleAlert },
  off: { tone: "bg-wash text-ink", Icon: CircleSlash },
  quiet: { tone: "bg-wash text-mute", Icon: Moon },
} as const

export function HealthPill({ state, className }: { state: BillerState; className?: string }) {
  const { tone, Icon } = STATE[state]
  return (
    <span
      className={cn(
        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full pr-3 pl-2.5 text-[13px] font-semibold whitespace-nowrap",
        tone,
        className,
      )}
    >
      <Icon className="size-3.5" strokeWidth={2.5} aria-hidden />
      {t(`health.state.${state}`)}
    </span>
  )
}
