import { t } from "@uchi/i18n"
import { Wordmark } from "@/components/uchi-mark"
import { SoonChip } from "@/components/ui/panel"
import { cn } from "@/lib/app/cn"

/**
 * The card before it exists (S03 makes it): its face and one line on what it does, with nothing invented on it (no
 * number, no name). It sits beside the balance on Home: Uchi is bills and a card (DESIGN.md § Overview).
 */
export function CardTeaser({ className }: { className?: string }) {
  return (
    <section
      aria-labelledby="card-teaser"
      className={cn("flex flex-col rounded-xl border border-rule bg-card p-5 sm:p-6", className)}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="card-teaser" className="font-display text-section-title">
          {t("home.card.title")}
        </h2>
      </div>
      {/* between 640 and 1024 px the face sits beside its words instead of filling the row */}
      <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-6 lg:flex-col lg:items-stretch lg:gap-4">
        <CardFace className="w-full sm:max-w-[320px] lg:max-w-none" />
        <div>
          <p className="text-body-sm text-mute">{t("home.card.body")}</p>
          <SoonChip label={t("home.card.soon")} className="mt-3" />
        </div>
      </div>
    </section>
  )
}

/** The face alone (DESIGN.md § Components, Card face): ink, the wordmark, the mode chip, its warm glow. */
export function CardFace({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        "relative aspect-[1.586] w-full overflow-hidden rounded-lg bg-ink text-on-ink shadow-lift",
        className,
      )}
    >
      <span className="glow" />
      <svg
        viewBox="0 0 320 200"
        aria-hidden
        className="absolute inset-0 size-full opacity-[0.09]"
        fill="none"
        stroke="currentColor"
      >
        <circle cx="300" cy="230" r="170" strokeWidth="1" />
        <ellipse cx="300" cy="230" rx="80" ry="170" strokeWidth="1" />
        <ellipse cx="300" cy="230" rx="170" ry="70" strokeWidth="1" />
        <path d="M130 230h340M300 60v340" strokeWidth="1" />
      </svg>
      <Wordmark className="absolute top-[9%] left-[6%] text-[clamp(18px,7cqw,24px)]" />
      <span className="absolute top-[9%] right-[6%] rounded-full bg-butter px-2 py-0.5 font-mono text-[10px] font-medium tracking-[0.08em] text-ink uppercase">
        {t("home.card.label")}
      </span>
      <span className="absolute bottom-[10%] left-[6%] font-mono text-[11px] tracking-[0.08em] text-on-ink/60 uppercase">
        {t("home.card.face")}
      </span>
    </div>
  )
}
