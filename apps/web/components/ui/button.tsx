"use client"
import Link from "next/link"
import type { ComponentProps, ReactNode } from "react"
import { cn } from "@/lib/app/cn"

type Variant = "primary" | "secondary" | "quiet" | "plain" | "onInk" | "onInkGhost"
type Size = "lg" | "md" | "sm"

const VARIANT: Record<Variant, string> = {
  // the one action per view: an ink pill, paper words (DESIGN.md § Components)
  primary: "bg-ink text-on-ink hover:bg-ink/85 disabled:bg-ink/40 aria-disabled:bg-ink/40",
  // outline on paper or white, beside the ink pill
  secondary:
    "border border-rule bg-card text-ink hover:bg-paper disabled:text-mute disabled:hover:bg-card aria-disabled:text-mute",
  // chips, presets, quiet actions: sunken wash
  quiet:
    "bg-wash text-ink hover:bg-[color-mix(in_oklab,var(--color-wash),var(--color-ink)_6%)] disabled:text-mute disabled:hover:bg-wash aria-disabled:text-mute",
  plain:
    "px-0! font-semibold text-ink underline-offset-4 hover:underline disabled:text-mute disabled:hover:no-underline",
  // inside an ink card: a paper pill
  onInk: "bg-on-ink text-ink hover:bg-white disabled:opacity-60 disabled:hover:bg-on-ink",
  // inside an ink card, beside the paper pills: an outline with the same padding (plain's px-0 left it cramped)
  onInkGhost:
    "border border-on-ink/25 bg-transparent text-on-ink hover:bg-white/10 disabled:opacity-60 max-sm:px-2 max-sm:text-[14px]",
}
const SIZE: Record<Size, string> = {
  lg: "h-12 px-6 text-[16px]",
  md: "h-11 px-5 text-[15px]",
  sm: "h-9 px-4 text-[14px] pointer-coarse:after:absolute pointer-coarse:after:-inset-y-1 pointer-coarse:after:inset-x-0",
}

const base =
  "relative inline-flex select-none items-center justify-center gap-2 rounded-full font-semibold tracking-[-0.011em] whitespace-nowrap transition-[background-color,color,translate,opacity] duration-200 ease-(--ease-out) active:translate-y-px disabled:cursor-not-allowed disabled:active:translate-y-0 aria-disabled:cursor-not-allowed aria-busy:cursor-progress [&_svg]:shrink-0"

export function buttonClass(variant: Variant = "primary", size: Size = "md", extra?: string) {
  return cn(base, VARIANT[variant], SIZE[size], extra)
}

export function Button({
  variant = "primary",
  size = "md",
  busy,
  className,
  children,
  ...rest
}: ComponentProps<"button"> & { variant?: Variant; size?: Size; busy?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      aria-busy={busy || undefined}
      className={buttonClass(variant, size, className)}
    >
      {busy ? <Spinner /> : null}
      {children}
    </button>
  )
}

export function ButtonLink({
  href,
  variant = "primary",
  size = "md",
  className,
  children,
  ...rest
}: { href: string; variant?: Variant; size?: Size; className?: string; children: ReactNode } & Omit<
  ComponentProps<typeof Link>,
  "href" | "className"
>) {
  return (
    <Link href={href} {...rest} className={buttonClass(variant, size, className)}>
      {children}
    </Link>
  )
}

export function Spinner({ className = "size-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={cn("animate-spin motion-reduce:animate-none", className)}
      aria-hidden
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.25"
        strokeWidth="3"
      />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  )
}
