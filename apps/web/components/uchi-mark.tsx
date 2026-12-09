import { t } from "@uchi/i18n"
import { cn } from "@/lib/app/cn"

/** Uchi's icon: the paper "u" on an ink square, with the orange live dot riding its right stem (DESIGN.md § Components). */
export function UchiMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="9" className="fill-ink" />
      <path
        d="M9.5 11v6a5.5 5.5 0 0 0 11 0v-6"
        className="fill-none stroke-on-ink"
        strokeWidth="3.4"
        strokeLinecap="round"
      />
      <circle cx="24.6" cy="8.2" r="2.7" className="fill-live" />
    </svg>
  )
}

/**
 * The wordmark: "uchi" in Funnel Display 700, the dot of its i drawn as the orange live dot, the one mark the product
 * repeats wherever something is happening now. Screen readers hear "Uchi".
 */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span
      translate="no"
      className={cn(
        "relative inline-flex items-baseline font-display text-[23px] leading-none font-bold tracking-[-0.045em]",
        className,
      )}
    >
      <span className="sr-only">{t("brand.name")}</span>
      <span aria-hidden className="inline-flex items-baseline">
        uch
        <span className="relative inline-block">
          {"ı"}
          <span className="absolute top-[0.02em] left-1/2 size-[0.25em] -translate-x-1/2 rounded-full bg-live" />
        </span>
      </span>
    </span>
  )
}
