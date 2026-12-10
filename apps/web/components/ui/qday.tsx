import { t } from "@uchi/i18n"
import Image from "next/image"
import { cn } from "@/lib/app/cn"
import { QDAY_LOGO } from "@/lib/biller-logos"

/**
 * The mode chip (DESIGN.md § Components): butter, mono capitals, "TEST NETWORK". `mark` adds QDay's mark in front
 * (the sidebar foot, the landing); on ink pass `onInk` so the mark turns paper.
 */
export function TestNetworkChip({
  className,
  mark = false,
  markClassName,
  onInk = false,
}: {
  className?: string
  mark?: boolean
  /** Classes for the QDay mark alone (the site's header drops it on the narrowest phones, where its menu shows it). */
  markClassName?: string
  onInk?: boolean
}) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      {mark ? (
        <Image
          src={QDAY_LOGO}
          alt={t("brand.qday")}
          width={73}
          height={24}
          className={cn("h-3.5 w-auto", onInk && "invert", markClassName)}
        />
      ) : null}
      <span className="rounded-full bg-butter px-2 py-0.5 font-mono text-[10px] font-medium tracking-[0.08em] whitespace-nowrap text-ink uppercase">
        {t("app.testNetwork")}
      </span>
    </span>
  )
}
