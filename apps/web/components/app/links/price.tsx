"use client"
import { useQuery } from "@tanstack/react-query"
import { abroadOf, type BillKind, NAIRA_PRESETS_KOBO } from "@uchi/config"
import { parseNaira, usdForKobo } from "@uchi/core"
import { t } from "@uchi/i18n"
import { useState } from "react"
import { AmountInput } from "@/components/app/pay/flow"
import { planName } from "@/components/app/pay/spec"
import { billerName } from "@/components/ui/biller"
import { Skeleton } from "@/components/ui/panel"
import { api, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { billAmount, naira } from "@/lib/app/format"

type Stop = { id: string; values: Record<string, string> }

/**
 * The price of a bill someone else pays (a sticker's tap, a link's edit): typed naira for electricity and airtime
 * (inside the biller's minimum and maximum), a plan for data, the decoder's renewal for TV, priced in dollars now.
 */
export function useBillPrice({
  kind,
  serviceId,
  presetKobo = null,
  renewKobo = null,
  start,
}: {
  kind: BillKind
  serviceId: string
  presetKobo?: string | null
  renewKobo?: string | null
  /** What an edit starts from: the link's amount or plan. */
  start?: { kobo?: string | null; plan?: string | null }
}) {
  const keypad =
    !presetKobo && (kind === "electricity" || kind === "airtime" || kind === "airtime-abroad")
  const [typed, setTyped] = useState(
    keypad && start?.kobo ? (BigInt(start.kobo) / 100n).toString() : "",
  )
  const [plan, setPlan] = useState<string | null>(start?.plan ?? null)
  const catalogue = useQuery({
    queryKey: keys.catalogue(kind),
    queryFn: () => api.catalogue(kind),
    staleTime: 60_000,
  })
  // airtime abroad prices at its own country's rate
  const abroad = kind === "airtime-abroad"
  const rate = useQuery({
    queryKey: abroad ? keys.rateFor(serviceId) : keys.rate,
    queryFn: () => (abroad ? api.rateFor(serviceId) : api.rate()),
    staleTime: 30_000,
  })
  const service = catalogue.data?.services.find((s) => s.serviceId === serviceId)
  const plans = (catalogue.data?.plans ?? []).filter((p) => p.serviceId === serviceId)

  const kobo: bigint | null = presetKobo
    ? BigInt(presetKobo)
    : keypad
      ? parseNaira(typed)
      : kind === "tv"
        ? renewKobo
          ? BigInt(renewKobo)
          : null
        : plan
          ? BigInt(plans.find((p) => p.code === plan)?.kobo ?? "0")
          : null
  const minKobo = service?.minKobo ? BigInt(service.minKobo) : 0n
  const maxKobo = service?.maxKobo ? BigInt(service.maxKobo) : null
  const rateParts = rate.data
    ? { scaled: BigInt(rate.data.scaled), decimals: rate.data.decimals }
    : null
  const dollars = kobo && kobo > 0n && rateParts ? usdForKobo(kobo, rateParts) : null
  const problem: Stop | null =
    keypad && kobo !== null
      ? kobo < minKobo
        ? { id: "below-minimum", values: { min: billAmount(minKobo, serviceId) } }
        : maxKobo && kobo > maxKobo
          ? {
              id: "above-maximum",
              values: { biller: billerName(serviceId), max: billAmount(maxKobo, serviceId) },
            }
          : null
      : null
  const ready = kobo !== null && kobo > 0n && !problem && (kind !== "data" || plan !== null)
  return {
    kind,
    serviceId,
    keypad,
    typed,
    setTyped,
    plan,
    setPlan,
    plans,
    loading: catalogue.isPending,
    kobo,
    minKobo,
    dollars,
    problem,
    ready,
  }
}

export type BillPrice = ReturnType<typeof useBillPrice>

/** The keypad (electricity, airtime) or the plans (data); nothing for a bill whose price is fixed. */
export function PriceInput({ price, they = false }: { price: BillPrice; they?: boolean }) {
  if (price.keypad)
    return (
      <section className="flex flex-col gap-3">
        <p className="text-[15px] font-semibold">{t("t.amount")}</p>
        <AmountInput
          presets={
            price.kind === "airtime-abroad"
              ? (abroadOf(price.serviceId)?.presets ?? []).map((n) => BigInt(n) * 100n)
              : price.kind === "airtime"
                ? NAIRA_PRESETS_KOBO.airtime
                : NAIRA_PRESETS_KOBO.electricity
          }
          serviceId={price.serviceId}
          value={price.typed}
          onChange={price.setTyped}
          dollars={price.dollars}
          minKobo={price.minKobo}
          problem={price.problem}
          balance={null}
          they={they}
        />
      </section>
    )
  if (price.kind !== "data") return null
  return (
    <section className="flex flex-col gap-3">
      <p className="text-[15px] font-semibold">{t("t.plan")}</p>
      {price.loading ? (
        <Skeleton className="h-28 w-full rounded-2xl" />
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {price.plans.slice(0, 12).map((p) => (
            <li key={p.code}>
              <button
                type="button"
                aria-pressed={price.plan === p.code}
                onClick={() => price.setPlan(p.code)}
                className={cn(
                  "flex w-full items-center justify-between gap-3 rounded-2xl border bg-card px-4 py-3 text-left",
                  price.plan === p.code
                    ? "border-ink ring-3 ring-ink/15"
                    : "border-rule hover:border-ink/40",
                )}
              >
                <span className="min-w-0 truncate text-[15px] font-medium">{planName(p.name)}</span>
                <span className="digits shrink-0 text-[14px] text-mute">{naira(p.kobo)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
