import { cn } from "@/lib/app/cn"

/** The receipt's tear: a dashed line with paper notches cut into both edges of the card. */
export function Tear() {
  return (
    <div aria-hidden className="relative my-5 flex items-center">
      <span className="absolute left-0 size-6 -translate-x-1/2 rounded-full border border-rule bg-paper" />
      <span className="mx-5 w-full border-t-2 border-dashed border-rule" />
      <span className="absolute right-0 size-6 translate-x-1/2 rounded-full border border-rule bg-paper" />
    </div>
  )
}

/** One labelled value under the tear: a mono label over a bold value. */
export function Field({
  label,
  align = "left",
  className,
  children,
}: {
  label: string
  align?: "left" | "right"
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn("min-w-0", align === "right" && "text-right", className)}>
      <dt className="label text-mute">{label}</dt>
      <dd className="mt-1 font-semibold">{children}</dd>
    </div>
  )
}

/** Three bars: held, sent, delivered. Done bars are ink, the live one pulses orange. */
export function Progress({ status }: { status: string }) {
  const n = status === "held" ? 1 : 2
  return (
    <div aria-hidden className="mt-5 grid grid-cols-3 gap-1.5">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className={cn(
            "h-1.5 rounded-full",
            i < n
              ? "bg-ink"
              : i === n
                ? "animate-pulse bg-live motion-reduce:animate-none"
                : "bg-wash",
          )}
        />
      ))}
    </div>
  )
}

/** The countdown chip beside the status pill: when the money comes back by itself. */
export function ClockChip({ late, children }: { late?: boolean; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "amount inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[12px]",
        late ? "bg-warning-surface text-warning" : "bg-paper text-ink",
      )}
    >
      <span aria-hidden className="size-1.5 rounded-full bg-live" />
      {children}
    </span>
  )
}
