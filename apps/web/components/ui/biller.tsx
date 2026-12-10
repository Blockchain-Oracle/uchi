import type { BillerId } from "@uchi/config"
import { tMaybe } from "@uchi/i18n"
import { LogoDisc } from "@/components/coin"
import { cn } from "@/lib/app/cn"
import { BILLER_LOGO } from "@/lib/biller-logos"

const KIND_TILE: Record<string, string> = {
  electricity: "bg-kind-electricity",
  airtime: "bg-kind-airtime",
  data: "bg-kind-data",
  tv: "bg-kind-tv",
  exam: "bg-kind-exam",
  "airtime-abroad": "bg-kind-airtime",
}

export const billerName = (id: string) => tMaybe(`biller.${id}`) ?? id

/** A biller's real logo in a circle, on its kind's tint (a list row's tile). */
export function BillerLogo({
  serviceId,
  kind,
  size = "size-11",
  tile = false,
  className,
}: {
  serviceId: string
  kind?: string
  size?: string
  tile?: boolean
  className?: string
}) {
  const src = BILLER_LOGO[serviceId as BillerId]
  const disc = src ? (
    <LogoDisc src={src} className={cn(tile ? "size-[74%]" : size, "ring-1 ring-rule")} />
  ) : (
    <span className={cn(size, "rounded-full bg-wash")} />
  )
  if (!tile) return <span className={className}>{disc}</span>
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center rounded-full",
        KIND_TILE[kind ?? ""] ?? "bg-wash",
        size,
        className,
      )}
    >
      {disc}
    </span>
  )
}
