import { cn } from "@/lib/app/cn"

/**
 * "Port Harcourt Electric · •••• 1111": the words before the number may be cut on a narrow screen, the last four
 * never are (they are what a payer checks against the meter).
 */
export function BillLine({
  parts,
  last4,
  className,
}: {
  parts: (string | null | undefined | false)[]
  last4: string
  className?: string
}) {
  const lead = parts.filter(Boolean).join(" · ")
  return (
    <p className={cn("flex min-w-0 items-baseline gap-1", className)}>
      {lead ? <span className="min-w-0 truncate">{lead} ·</span> : null}
      <Last4 n={last4} className="shrink-0" />
    </p>
  )
}

/** "•••• 1111", the same everywhere: the app's sans with even figures, never split, never spaced out like a token. */
export function Last4({ n, className }: { n: string; className?: string }) {
  return <span className={cn("whitespace-nowrap tabular-nums", className)}>•••• {n}</span>
}
