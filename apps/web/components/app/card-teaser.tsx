"use client"
import type { CardView } from "@uchi/api"
import { t } from "@uchi/i18n"
import { ArrowRight } from "lucide-react"
import Link from "next/link"
import { Wordmark } from "@/components/uchi-mark"
import { useHref } from "@/lib/app/base"
import { type FaceState, faceState, leftLine, ownCard } from "@/lib/app/card"
import { cn } from "@/lib/app/cn"

/**
 * The card beside the balance on Home (Uchi is bills and a card, DESIGN.md § Overview): the person's card with what
 * it has left once they have one, else its face with nothing invented on it and Get a card.
 */
export function CardTeaser({ className, cards = [] }: { className?: string; cards?: CardView[] }) {
  const href = useHref()
  const { mine, count } = ownCard(cards)
  if (mine)
    return (
      <section
        aria-labelledby="card-teaser"
        className={cn("flex flex-col rounded-xl border border-rule bg-card p-5 sm:p-6", className)}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="card-teaser" className="font-display text-section-title">
            {count > 1 ? t("home.card.rows") : t("home.card.row")}
          </h2>
          <Link href={href("/card")} className="text-sm font-semibold text-mute hover:text-ink">
            {t("home.card.see")}
          </Link>
        </div>
        <Link
          href={href(`/card/${mine.id}`)}
          className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-6 lg:flex-col lg:items-stretch lg:gap-4"
        >
          <CardFace
            name={mine.name}
            last4={mine.last4}
            state={faceState(mine)}
            className="w-full sm:max-w-[320px] lg:max-w-none"
          />
          <span className="block">
            <span className="block font-semibold">{mine.name}</span>
            <span className="mt-0.5 block text-body-sm text-mute">{leftLine(mine)}</span>
          </span>
        </Link>
      </section>
    )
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
          <Link
            href={href("/card")}
            className="mt-3 inline-flex items-center gap-1.5 text-[15px] font-semibold underline-offset-4 hover:underline"
          >
            {t("card.get")}
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
      </div>
    </section>
  )
}

/**
 * The face alone (DESIGN.md § Components, Card face): ink, the wordmark, the mode chip, its warm glow. A card the
 * issuer has made also carries its name and last four; a frozen one frost, a stopped or ended one its state word.
 */
export function CardFace({
  className,
  name,
  last4,
  state,
}: {
  className?: string
  name?: string
  last4?: string | null
  state?: FaceState
}) {
  const made = name !== undefined
  // a card that can no longer spend keeps its ink face; its state word takes the mode chip's place
  const over = state === "stopped" || state === "ended" || state === "failed"
  return (
    <div
      aria-hidden
      className={cn(
        "@container relative aspect-[1.586] w-full overflow-hidden rounded-lg bg-ink text-on-ink shadow-lift",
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
      <span
        className={cn(
          "absolute top-[9%] right-[6%] rounded-full px-2 py-0.5 font-mono text-[10px] font-medium tracking-[0.08em] uppercase",
          over ? "bg-on-ink text-ink" : "bg-butter text-ink",
        )}
      >
        {over ? t(`card.state.${state}`) : t("home.card.label")}
      </span>
      {made ? (
        <>
          <span
            className={cn(
              "absolute bottom-[10%] left-[6%] max-w-[55%] truncate font-display text-[clamp(14px,6cqw,20px)] font-semibold tracking-[-0.02em]",
              over && "text-on-ink/60",
            )}
          >
            {name}
          </span>
          {last4 ? (
            <span
              className={cn(
                "amount absolute right-[6%] bottom-[10%] font-mono text-[clamp(12px,5cqw,16px)] tracking-[0.12em] whitespace-nowrap",
                over ? "text-on-ink/50" : "text-on-ink/85",
              )}
            >
              {/* a small face (the allowance page, a narrow column) keeps only the digits, clear of the name */}
              <span className="@max-[15rem]:hidden">•••• </span>
              {last4}
            </span>
          ) : null}
          {state === "making" ? (
            <span className="absolute top-1/2 left-[6%] -translate-y-1/2 font-mono text-[11px] tracking-[0.08em] text-on-ink/60 uppercase">
              {t("card.state.making")}
            </span>
          ) : null}
          {state === "frozen" ? (
            <span className="absolute inset-0 grid place-items-center bg-on-ink/10 backdrop-blur-[1.5px]">
              <span className="rounded-full bg-on-ink px-3 py-1 font-mono text-[11px] font-medium tracking-[0.08em] text-ink uppercase">
                {t("card.state.frozen")}
              </span>
            </span>
          ) : null}
        </>
      ) : (
        <span className="absolute bottom-[10%] left-[6%] font-mono text-[11px] tracking-[0.08em] text-on-ink/60 uppercase">
          {t("home.card.face")}
        </span>
      )}
    </div>
  )
}
