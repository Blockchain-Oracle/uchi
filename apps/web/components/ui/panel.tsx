import type { ComponentProps, ReactNode } from "react"
import { cn } from "@/lib/app/cn"

/** A white card: 1 px rule, radius 28 (DESIGN.md § Components, Card). */
export function Panel({ className, ...rest }: ComponentProps<"section">) {
  return (
    <section
      {...rest}
      className={cn("rounded-xl border border-rule bg-card p-5 sm:p-6", className)}
    />
  )
}

/** A section title: Funnel Display 20, tight. */
export function SectionTitle({ className, ...rest }: ComponentProps<"h2">) {
  return <h2 {...rest} className={cn("font-display text-section-title", className)} />
}

/** A section head above a card: the title and one muted line, with an optional action on the right. */
export function SectionHead({
  id,
  title,
  line,
  action,
  className,
}: {
  id?: string
  title: string
  line?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn("flex items-end justify-between gap-3 px-1", className)}>
      <div className="min-w-0">
        <SectionTitle id={id}>{title}</SectionTitle>
        {line ? <p className="mt-0.5 text-body-sm text-mute">{line}</p> : null}
      </div>
      {action}
    </div>
  )
}

/** A page title: Funnel Display 30, with an optional line under it. */
export function PageTitle({
  title,
  line,
  className,
}: {
  title: string
  line?: ReactNode
  className?: string
}) {
  return (
    <div className={className}>
      <h1 className="font-display text-page-title">{title}</h1>
      {line ? <p className="mt-1.5 text-body-md text-mute">{line}</p> : null}
    </div>
  )
}

/** A mono label in capitals: "BALANCE ON AEVUM", "METER", "UCHI RECEIPT". */
export function Label({ className, ...rest }: ComponentProps<"p">) {
  return <p {...rest} className={cn("label text-mute", className)} />
}

/** A skeleton the shape of what's coming. */
export function Skeleton({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("block animate-pulse rounded-md bg-wash motion-reduce:animate-none", className)}
    />
  )
}

/** The live dot: orange, pulsing while something is happening now (DESIGN.md § Colors, live). */
export function LiveDot({ className, still = false }: { className?: string; still?: boolean }) {
  return (
    <span aria-hidden className={cn("relative flex size-2 shrink-0", className)}>
      {still ? null : (
        <span className="absolute inset-0 animate-ping rounded-full bg-live opacity-60 motion-reduce:animate-none" />
      )}
      <span className="relative size-2 rounded-full bg-live" />
    </span>
  )
}

/** A status that isn't an action: muted words after the live dot (never drawn as a button). */
export function StatusLine({
  children,
  tone = "go",
}: {
  children: ReactNode
  tone?: "go" | "wait"
}) {
  return (
    <p className="flex items-center gap-2 text-body-sm text-mute">
      {tone === "go" ? (
        <LiveDot />
      ) : (
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-warning/70" />
      )}
      {children}
    </p>
  )
}

/** "Coming next" is a state, not something live: a butter chip, never the orange dot (DESIGN.md § Colors). */
export function SoonChip({ label, className }: { label: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex rounded-full bg-butter px-2.5 py-1 font-mono text-[10px] font-medium tracking-[0.08em] whitespace-nowrap text-ink uppercase",
        className,
      )}
    >
      {label}
    </span>
  )
}
