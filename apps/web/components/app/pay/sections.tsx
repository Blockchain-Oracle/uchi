"use client"
import type { NameCheckAnswer } from "@uchi/api"
import { t } from "@uchi/i18n"
import { BadgeCheck, Check, Pencil } from "lucide-react"
import type { ReactNode } from "react"
import { BillerLogo, billerName } from "@/components/ui/biller"
import { Button } from "@/components/ui/button"
import { ConditionLine, fixLabel } from "@/components/ui/condition"
import { Skeleton } from "@/components/ui/panel"
import { cn } from "@/lib/app/cn"
import { naira } from "@/lib/app/format"

/** One step of Pay: open while it's being answered, a summary line with Change once it is. */
export function Step({
  n,
  title,
  open,
  summary,
  onChange,
  children,
}: {
  n: number
  title: string
  open: boolean
  summary?: ReactNode
  onChange?: () => void
  children?: ReactNode
}) {
  if (!open && !summary) return null
  return (
    <section
      aria-labelledby={`step-${n}`}
      className={cn(
        "rounded-xl border border-rule bg-card transition-[padding] duration-300",
        open ? "p-5 sm:p-6" : "py-3 pr-3 pl-4 sm:pl-5",
      )}
    >
      {open ? (
        <>
          <h2 id={`step-${n}`} className="font-display text-section-title">
            {title}
          </h2>
          <div className="mt-4">{children}</div>
        </>
      ) : (
        <div className="flex items-center gap-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-ink text-on-ink">
            <Check className="size-3.5" strokeWidth={3} aria-hidden />
          </span>
          <h2 id={`step-${n}`} className="sr-only">
            {title}
          </h2>
          <div className="min-w-0 flex-1">{summary}</div>
          {onChange ? (
            <button
              type="button"
              onClick={onChange}
              className="hit-44 inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-rule px-3.5 text-[14px] font-semibold text-ink transition-colors hover:bg-paper"
            >
              <Pencil className="size-3.5" aria-hidden />
              {/* on the narrowest phones the pencil alone, so the summary keeps one line */}
              <span className="max-[380px]:sr-only">{t("app.change")}</span>
            </button>
          ) : null}
        </div>
      )}
    </section>
  )
}

/** "Is this them?" (DESIGN.md § Name card): the holder's name as the biller sends it, then what it knows. */
export function NameCard({
  biller,
  answer,
  loading,
  onYes,
  onChangeNumber,
  onRetry,
  values = {},
  save,
}: {
  biller: string
  /** Signed in: Save this bill, under the name. */
  save?: ReactNode
  answer: NameCheckAnswer | undefined
  /** Words for a refusal the server sends bare (biller, numberKind, last4). */
  values?: Record<string, string>
  loading: boolean
  onYes: () => void
  onChangeNumber: () => void
  onRetry: () => void
}) {
  if (loading || !answer) {
    return (
      <div aria-busy className="flex flex-col gap-3">
        <p className="text-body-sm text-mute">
          {t("pay.name.checking", { biller: billerName(biller) })}
        </p>
        <div className="rounded-2xl bg-paper p-5">
          <Skeleton className="h-8 w-3/4" />
          <Skeleton className="mt-3 h-4 w-1/2" />
          <Skeleton className="mt-2 h-4 w-1/3" />
        </div>
      </div>
    )
  }
  if (answer.kind === "condition") {
    const retry = answer.id === "name-check-unavailable"
    const filled = { ...values, ...answer.values }
    return (
      <ConditionLine
        id={answer.id}
        values={filled}
        field={answer.id === "name-not-found"}
        action={
          <Button variant="quiet" size="sm" onClick={retry ? onRetry : onChangeNumber}>
            {fixLabel(answer.id, filled) ?? t("pay.name.change")}
          </Button>
        }
      />
    )
  }
  if (answer.kind === "test-number" || answer.kind === "none") {
    return (
      <div className="flex flex-col gap-4">
        <p className="flex items-center gap-2 text-body-md">
          <BadgeCheck className="size-5 text-mute" aria-hidden />
          {answer.kind === "test-number"
            ? t("condition.test-number-no-name")
            : t("pay.name.noCheck", { biller: billerName(biller) })}
        </p>
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <Button size="lg" onClick={onYes} className="max-sm:w-full">
            {t("pay.number.continue")}
          </Button>
          <Button variant="secondary" size="lg" onClick={onChangeNumber} className="max-sm:w-full">
            {t("pay.name.change")}
          </Button>
        </div>
      </div>
    )
  }
  const facts = [
    answer.address,
    answer.owesKobo ? t("pay.name.owes", { amount: naira(answer.owesKobo) }) : null,
    answer.minimumKobo ? t("pay.name.minimum", { amount: naira(answer.minimumKobo) }) : null,
    answer.status && answer.dueDate
      ? t("pay.name.status", { status: answer.status, date: answer.dueDate })
      : null,
    answer.bouquet ? t("pay.name.bouquet", { bouquet: answer.bouquet }) : null,
  ].filter(Boolean)
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-2xl bg-paper p-5">
        <div className="flex items-center gap-2 text-body-sm text-mute">
          <BillerLogo serviceId={biller} size="size-6" />
          {t("pay.name.source", { biller: billerName(biller) })}
        </div>
        <p className="mt-3 font-display text-[26px] leading-[1.1] font-semibold tracking-[-0.03em] break-words uppercase sm:text-[30px]">
          {answer.name}
          <BadgeCheck
            className="ml-2 inline size-6 align-[-0.1em] text-delivered"
            aria-label={t("receipt.nameCheckedShort")}
          />
        </p>
        {facts.length > 0 ? (
          <ul className="mt-2 flex flex-col gap-0.5 text-body-sm text-mute">
            {facts.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        ) : null}
      </div>
      {/* phones: both full width, the main action on top */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <Button size="lg" onClick={onYes} className="max-sm:w-full">
          {t("pay.name.yes")}
        </Button>
        <Button variant="secondary" size="lg" onClick={onChangeNumber} className="max-sm:w-full">
          {t("pay.name.change")}
        </Button>
      </div>
      {save}
    </div>
  )
}
