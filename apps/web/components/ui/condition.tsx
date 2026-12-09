import { tMaybe } from "@uchi/i18n"
import { CircleAlert } from "lucide-react"
import type { ReactNode } from "react"
import { cn } from "@/lib/app/cn"

/**
 * A condition from the graph, in its words, with its fix beside it. `field` errors (a field's own problem) are red;
 * everything else (a limit, a biller down, a price that moved) reads in ink (DESIGN.md: red only for a field's own
 * error, always with its fix).
 */
export function ConditionLine({
  id,
  values = {},
  field = false,
  action,
  className,
}: {
  id: string
  values?: Record<string, string>
  field?: boolean
  action?: ReactNode
  className?: string
}) {
  const text = tMaybe(`condition.${id}`, values) ?? id
  return (
    <div
      role={field ? "alert" : "status"}
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 text-body-sm",
        field ? "text-danger" : "text-ink",
        className,
      )}
    >
      <span className="flex items-start gap-1.5">
        <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        {text}
      </span>
      {action}
    </div>
  )
}

export const fixLabel = (id: string, values: Record<string, string> = {}) =>
  tMaybe(`condition.${id}.fix`, values)
