import type { BillerId } from "@uchi/config"
import { tMaybe } from "@uchi/i18n"
import { LogoDisc } from "@/components/coin"
import { cn } from "@/lib/app/cn"
import { BILLER_FLAG, BILLER_LOGO } from "@/lib/biller-logos"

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
  const flag = BILLER_FLAG[serviceId as BillerId]
  const box = tile ? "size-[74%]" : size
  const logo = src ? (
    <LogoDisc src={src} className={cn(flag ? "size-full" : box, "ring-1 ring-rule")} />
  ) : (
    <span className={cn(size, "rounded-full bg-wash")} />
  )
  // the operator's own logo, and which country it sells in
  const disc = flag ? (
    <span className={cn("relative inline-grid place-items-center", box)}>
      {logo}
      <img
        src={flag}
        alt=""
        aria-hidden
        className="absolute -right-0.5 -bottom-0.5 size-[38%] rounded-full object-cover ring-2 ring-card"
      />
    </span>
  ) : (
    logo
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
