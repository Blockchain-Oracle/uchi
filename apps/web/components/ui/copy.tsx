"use client"
import { t } from "@uchi/i18n"
import { Check, Copy } from "lucide-react"
import { useState } from "react"
import { cn } from "@/lib/app/cn"

/** Copies text and says so for two seconds. */
export function CopyButton({
  text,
  label = t("app.copy"),
  done = t("app.copied"),
  className,
  compact = false,
}: {
  text: string
  label?: string
  done?: string
  className?: string
  compact?: boolean
}) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text).catch(() => undefined)
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      }}
      aria-label={compact ? label : undefined}
      className={cn(
        "hit-44 inline-flex items-center gap-1.5 rounded-full font-semibold transition-colors",
        compact
          ? "size-9 justify-center bg-wash hover:bg-rule"
          : "h-9 border border-rule bg-card px-3.5 text-[14px] hover:bg-paper",
        className,
      )}
    >
      {copied ? (
        <Check className="size-4 text-delivered" aria-hidden />
      ) : (
        <Copy className="size-4" aria-hidden />
      )}
      {compact ? <span className="sr-only">{copied ? done : label}</span> : copied ? done : label}
      <span aria-live="polite" className="sr-only">
        {copied ? done : ""}
      </span>
    </button>
  )
}
