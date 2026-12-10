import { t, tMaybe } from "@uchi/i18n"
import { BadgeCheck, Clock } from "lucide-react"
import type { ReactNode } from "react"
import { BillerLogo, billerName } from "@/components/ui/biller"
import { cn } from "@/lib/app/cn"

/**
 * The bill as one card (DESIGN.md § Family pays): the logo, the name the biller gave with a check when it was
 * checked, the biller and the last four; then a tinted band with the money and a mono chip on the right. Shared by
 * the ask sheet, `/p`, `/t` and a saved bill.
 */
export function BillCard({
  serviceId,
  kind,
  name,
  last4,
  plan,
  label,
  money,
  under,
  chip,
  className,
}: {
  serviceId: string
  kind: string
  name: string | null
  last4: string
  plan?: string | null
  /** A mono label above the money ("THEY PAY"). */
  label?: string
  money: ReactNode
  under?: ReactNode
  chip?: ReactNode
  className?: string
}) {
  const kindWord = tMaybe(`kind.${kind}`) ?? kind
  return (
    <section className={cn("overflow-hidden rounded-[30px] border border-rule bg-card", className)}>
      <div className="flex items-center gap-3 p-5">
        <BillerLogo serviceId={serviceId} kind={kind} size="size-12" />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 font-semibold tracking-[-0.01em]">
            <span className="truncate">
              {name ? readable(name) : `${billerName(serviceId)} · ${kindWord}`}
            </span>
            {name ? (
              <BadgeCheck
                className="size-4 shrink-0 text-delivered"
                aria-label={t("p.checkedNow")}
              />
            ) : null}
          </p>
          <p className="truncate text-[14px] text-mute">
            {name ? `${billerName(serviceId)} · ` : ""}
            {plan ? `${plan} · ` : ""}
            <span className="whitespace-nowrap tabular-nums">•••• {last4}</span>
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3 border-t border-rule bg-paper/60 p-5">
        <div className="min-w-0">
          {label ? <p className="label mb-1.5 text-mute">{label}</p> : null}
          <div className="font-display text-[40px] leading-none font-semibold tracking-[-0.055em] tabular-nums sm:text-[50px]">
            {money}
          </div>
          {under ? <div className="mt-2 text-[14px] text-mute">{under}</div> : null}
        </div>
        {chip}
      </div>
    </section>
  )
}

/** A mono chip on wash: a clock and a time ("71 h left"), or a word. */
export function TimeChip({ children, live = false }: { children: ReactNode; live?: boolean }) {
  return (
    <span className="digits inline-flex h-8 items-center gap-2 rounded-full bg-wash px-3 text-[13px] whitespace-nowrap text-ink">
      {live ? (
        <span className="size-1.5 rounded-full bg-live motion-safe:animate-pulse" aria-hidden />
      ) : (
        <Clock className="size-3.5 text-mute" aria-hidden />
      )}
      {children}
    </span>
  )
}

/** "71 h", "45 min", "2 d": what's left until a time. */
export function left(untilMs: number, now: number): string {
  const ms = Math.max(0, untilMs - now)
  const h = Math.floor(ms / 3_600_000)
  if (h >= 72) return `${Math.round(h / 24)} d`
  if (h >= 1) return `${h} h`
  return `${Math.max(1, Math.ceil(ms / 60_000))} min`
}

/** A biller's all-capitals name as people write it ("ADEBAYO F." → "Adebayo F."); other names stay as given. */
function readable(name: string): string {
  if (name !== name.toUpperCase()) return name
  return name
    .toLowerCase()
    .replace(/(^|[\s.'-])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase())
}
