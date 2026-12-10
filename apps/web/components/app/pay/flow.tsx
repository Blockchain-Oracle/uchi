"use client"
import { useQuery } from "@tanstack/react-query"
import {
  AIRTIME_DEFAULT_KOBO,
  ALL_TEST_NUMBERS,
  abroadOf,
  type BillKind,
  DISCO_AREAS,
  NAIRA_PRESETS_KOBO,
  networkFor,
  TEST_CONTACT_PHONE,
  TEST_NUMBERS_WITHOUT_NAME_CHECK,
  WAEC_MAX_PINS,
} from "@uchi/config"
import { fieldDigits, localPhone, nigerianPhone, parseNaira, usdForKobo } from "@uchi/core"
import { t, tMaybe } from "@uchi/i18n"
import { ArrowLeft, Minus, Plus, Search } from "lucide-react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useEffect, useMemo, useState } from "react"
import { AddMoney } from "@/components/app/add-money"
import { useMe } from "@/components/app/providers"
import { BillerLogo, billerName } from "@/components/ui/biller"
import { Button } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { Skeleton } from "@/components/ui/panel"
import { useHref } from "@/lib/app/base"
import {
  api,
  type BillAskBody,
  type CataloguePlan,
  type CatalogueService,
  keys,
} from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { billAmount, naira, usd } from "@/lib/app/format"
import { SaveBill } from "../bills/save-bill"
import { AskSheet } from "../links/ask-sheet"
import { Review } from "./review"
import { NameCard, Step } from "./sections"
import { billersOf, numberValues, planName, type Spec, specFor } from "./spec"

type Draft = {
  biller: string | null
  number: string
  meterType: "prepaid" | "postpaid"
  plan: string | null
  /** TV: renew the current bouquet at the biller's price, or change plan. */
  renew: boolean
  naira: string
  qty: number
  phone: string
  numberDone: boolean
  named: boolean
  /** Opened from a saved bill's "Ask someone to pay": the last button asks instead of paying. */
  asking: boolean
  saved: string | null
}

const PHONE_KEY = "uchi.contactPhone"

function fromParams(p: URLSearchParams, kind: BillKind): Draft {
  const biller = p.get("biller")
  const number = (p.get("number") ?? "").replace(/\D/g, "")
  const spec = specFor(kind, biller)
  const okNumber = number.length >= spec.digits[0] && number.length <= spec.digits[1]
  return {
    biller: biller && billersOf(kind).includes(biller) ? biller : null,
    number,
    meterType: p.get("variant") === "postpaid" ? "postpaid" : "prepaid",
    plan: p.get("plan"),
    renew: p.get("renew") === "1",
    naira: p.get("naira") ?? "",
    qty: Math.min(WAEC_MAX_PINS, Math.max(1, Number(p.get("qty") ?? 1) || 1)),
    phone: p.get("phone") ?? "",
    numberDone: Boolean(biller && okNumber),
    named: p.get("ok") === "1",
    asking: p.get("ask") === "1",
    saved: p.get("saved"),
  }
}

function toParams(d: Draft): string {
  const q = new URLSearchParams()
  if (d.biller) q.set("biller", d.biller)
  if (d.number) q.set("number", d.number)
  if (d.meterType === "postpaid") q.set("variant", "postpaid")
  if (d.plan) q.set("plan", d.plan)
  if (d.renew) q.set("renew", "1")
  if (d.naira) q.set("naira", d.naira)
  if (d.qty > 1) q.set("qty", String(d.qty))
  if (d.phone) q.set("phone", d.phone)
  if (d.named) q.set("ok", "1")
  if (d.asking) q.set("ask", "1")
  if (d.saved) q.set("saved", d.saved)
  return q.toString()
}

export function PayFlow({ kind }: { kind: BillKind }) {
  const href = useHref()
  const params = useSearchParams()
  const me = useMe().data
  const [d, setD] = useState<Draft>(() => fromParams(new URLSearchParams(params?.toString()), kind))
  const [reviewing, setReviewing] = useState(false)
  const [askOpen, setAskOpen] = useState(false)
  const [restored, setRestored] = useState(false)

  // a draft survives refresh and back (D-S02-27): the URL first, then this tab's last draft of this kind
  useEffect(() => {
    if (!params?.toString()) {
      const saved = sessionStorage.getItem(`uchi.pay.${kind}`)
      if (saved) setD(fromParams(new URLSearchParams(saved), kind))
    }
    setRestored(true)
  }, [kind, params])
  useEffect(() => {
    if (!restored) return
    const q = toParams(d)
    window.history.replaceState(window.history.state, "", q ? `?${q}` : window.location.pathname)
    sessionStorage.setItem(`uchi.pay.${kind}`, q)
  }, [d, kind, restored])

  const set = (patch: Partial<Draft>) => setD((old) => ({ ...old, ...patch }))
  const spec = specFor(kind, d.biller)
  const catalogue = useQuery({
    queryKey: keys.catalogue(kind),
    queryFn: () => api.catalogue(kind),
    staleTime: 60_000,
  })
  // airtime abroad: that country's units per dollar; everything else naira per dollar
  const abroadId = kind === "airtime-abroad" ? d.biller : null
  const rate = useQuery({
    queryKey: abroadId ? keys.rateFor(abroadId) : keys.rate,
    queryFn: () => (abroadId ? api.rateFor(abroadId) : api.rate()),
    staleTime: 30_000,
    enabled: kind !== "airtime-abroad" || !!abroadId,
  })
  const services = catalogue.data?.services ?? []
  const service = services.find((s) => s.serviceId === d.biller)
  const plans = (catalogue.data?.plans ?? []).filter((p) => p.serviceId === d.biller)

  const isTest = ALL_TEST_NUMBERS.includes(d.number)
  const validNumber = spec.prefix
    ? isTest || (d.number.startsWith(spec.prefix) && d.number.length === spec.digits[0])
    : d.number.length >= spec.digits[0] && d.number.length <= spec.digits[1]
  // the JAMB profile check needs the PIN type first
  const checkVariant =
    kind === "electricity"
      ? d.meterType
      : spec.amount === "jamb-plan"
        ? (d.plan ?? undefined)
        : undefined
  const nameQ = useQuery({
    queryKey: ["name-check", d.biller, d.number, checkVariant],
    queryFn: () =>
      api.nameCheck({ serviceId: d.biller as string, number: d.number, variant: checkVariant }),
    enabled: spec.nameCheck && d.numberDone && !!d.biller && validNumber,
    staleTime: 25_000,
    retry: false,
  })
  const found = nameQ.data?.kind === "found" ? nameQ.data : null

  // contact phone: the payer's own, from last time; the test system's success line on a test number
  useEffect(() => {
    if (spec.contactPhone !== "field" || d.phone) return
    const last = localStorage.getItem(PHONE_KEY)
    if (isTest) set({ phone: TEST_CONTACT_PHONE })
    else if (last) set({ phone: last })
  }, [spec.contactPhone, d.phone, isTest])

  // airtime and data: the network is suggested from the number
  const suggested = spec.numberFirst ? networkFor(d.number) : null
  useEffect(() => {
    if (!spec.numberFirst || d.biller || d.number.length < 4) return
    const net = networkFor(d.number) ?? (isTest ? "mtn" : null)
    if (net) set({ biller: kind === "data" ? `${net}-data` : net })
  }, [spec.numberFirst, d.number, d.biller, isTest, kind])

  const askedNumber = spec.contactPhone === "number" ? d.phone || d.number : d.number
  const nameStepDone = !spec.nameCheck || d.named
  const amountOpen = d.numberDone && nameStepDone && !!d.biller

  // airtime opens at ₦100, a top-up the starter dollars cover; once, so clearing the field stays cleared
  const [defaulted, setDefaulted] = useState(false)
  useEffect(() => {
    if (kind !== "airtime" || !amountOpen || defaulted) return
    setDefaulted(true)
    if (!d.naira) set({ naira: String(AIRTIME_DEFAULT_KOBO / 100n) })
  }, [kind, amountOpen, defaulted, d.naira])

  // the amount, the plan or the count
  const kobo = useMemo(() => {
    if (spec.amount === "naira" || spec.amount === "local") return parseNaira(d.naira)
    if (spec.amount === "tv-plan" && d.renew)
      return found?.renewalKobo ? BigInt(found.renewalKobo) : null
    const plan = spec.amount === "count" ? plans[0] : plans.find((p) => p.code === d.plan)
    if (!plan) return null
    return BigInt(plan.kobo) * BigInt(spec.amount === "count" ? d.qty : 1)
  }, [spec.amount, d.naira, d.renew, d.plan, d.qty, plans, found])
  const minKobo = maxOf(
    service?.minKobo ? BigInt(service.minKobo) : 0n,
    found?.minimumKobo ? BigInt(found.minimumKobo) : 0n,
  )
  const maxKobo = service?.maxKobo ? BigInt(service.maxKobo) : null
  const rateParts = rate.data
    ? { scaled: BigInt(rate.data.scaled), decimals: rate.data.decimals }
    : null
  const dollars = kobo && kobo > 0n && rateParts ? usdForKobo(kobo, rateParts) : null
  const amountProblem: { id: string; values: Record<string, string> } | null =
    (spec.amount === "naira" || spec.amount === "local") && kobo !== null
      ? kobo < minKobo
        ? { id: "below-minimum", values: { min: billAmount(minKobo, d.biller) } }
        : maxKobo && kobo > maxKobo
          ? {
              id: "above-maximum",
              values: { biller: billerName(d.biller ?? ""), max: billAmount(maxKobo, d.biller) },
            }
          : null
      : null
  const phoneOk = spec.contactPhone !== "field" || /^\d{11}$/.test(d.phone)
  const canReview = amountOpen && kobo !== null && kobo > 0n && !amountProblem && phoneOk

  const ask: BillAskBody = {
    kind,
    serviceId: d.biller ?? "",
    number: askedNumber,
    ...(kind === "electricity" ? { variant: d.meterType, kobo: kobo?.toString() } : {}),
    ...(kind === "airtime" || kind === "airtime-abroad" ? { kobo: kobo?.toString() } : {}),
    ...(spec.amount === "plan" || spec.amount === "jamb-plan" ? { plan: d.plan ?? undefined } : {}),
    ...(spec.amount === "tv-plan"
      ? d.renew
        ? { variant: "renew", kobo: kobo?.toString() }
        : { variant: "change", plan: d.plan ?? undefined }
      : {}),
    ...(spec.amount === "count" ? { plan: plans[0]?.code, quantity: d.qty } : {}),
    ...(spec.contactPhone === "field" ? { phone: d.phone } : {}),
    ...(spec.contactPhone === "number" ? { phone: askedNumber } : {}),
  }

  const steps = spec.numberFirst
    ? ["number", "amount"]
    : ["biller", "number", ...(spec.nameCheck ? ["name"] : []), "amount"]
  const at =
    !d.biller && !spec.numberFirst
      ? "biller"
      : !d.numberDone
        ? "number"
        : !nameStepDone
          ? "name"
          : "amount"
  const stepN = steps.indexOf(at) + 1

  const resetFrom = (from: "biller" | "number") =>
    set(
      from === "biller"
        ? { biller: null, number: "", numberDone: false, named: false, plan: null, renew: false }
        : { numberDone: false, named: false, ...(spec.numberFirst ? { biller: null } : {}) },
    )

  return (
    <div className="flex w-full flex-col gap-4">
      <header className="flex items-center gap-3 pt-2">
        <Link
          href={href("/pay")}
          aria-label={t("app.back")}
          className="grid size-11 shrink-0 place-items-center rounded-full border border-rule bg-card transition-colors hover:bg-wash"
        >
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <div>
          <h1 className="font-display text-page-title">{t(`kind.${kind}`)}</h1>
          <p className="label mt-1 text-mute">
            {t("pay.step", { n: stepN, total: steps.length + 1 })}
          </p>
        </div>
      </header>

      {!spec.numberFirst ? (
        <Step
          n={1}
          title={t(`pay.biller.title.${kind}`)}
          open={!d.biller}
          summary={d.biller ? <BillerSummary id={d.biller} /> : null}
          onChange={() => resetFrom("biller")}
        >
          <BillerPicker
            kind={kind}
            services={services}
            loading={catalogue.isPending}
            onPick={(id) => set({ biller: id, plan: null })}
          />
        </Step>
      ) : null}

      <Step
        n={2}
        title={t(`pay.number.title.${spec.numberKind}`)}
        open={(spec.numberFirst || !!d.biller) && !d.numberDone}
        summary={
          d.numberDone ? (
            <span className="flex min-w-0 items-center gap-2.5">
              {spec.numberFirst && d.biller ? (
                <BillerLogo serviceId={d.biller} size="size-6" />
              ) : null}
              <span className="min-w-0">
                {/* a number abroad wraps between its groups on a narrow phone rather than lose its end */}
                <span
                  className={cn(
                    "digits block text-body-md",
                    spec.prefix ? "text-pretty" : "truncate",
                  )}
                >
                  {spec.prefix && d.number.startsWith(spec.prefix)
                    ? abroadNumber(d.number, spec.prefix)
                    : spec.prefix
                      ? d.number.replace(/(\d{3})(?=\d)/g, "$1 ") // a test number: grouped, without a country
                      : d.number}
                </span>
                {/* what the number is: the meter's type, JAMB's plan, or else the kind of number */}
                <span className="block truncate text-body-sm text-mute">
                  {kind === "electricity"
                    ? t(`pay.summary.${d.meterType}`)
                    : spec.numberFirst && d.biller
                      ? billerName(d.biller)
                      : spec.amount === "jamb-plan" && d.plan
                        ? planName(plans.find((p) => p.code === d.plan)?.name ?? "")
                        : t(`pay.number.title.${spec.numberKind}`)}
                </span>
              </span>
            </span>
          ) : null
        }
        onChange={() => resetFrom("number")}
      >
        <NumberStep
          kind={kind}
          spec={spec}
          d={d}
          set={set}
          plans={plans}
          suggested={suggested}
          valid={validNumber}
          onDone={() => set({ numberDone: true, named: false })}
        />
      </Step>

      {spec.nameCheck && d.numberDone && d.biller ? (
        <Step
          n={3}
          title={t("pay.name.title")}
          open={!d.named}
          summary={
            d.named ? (
              <span className="font-display text-[16px] font-semibold tracking-[-0.01em] uppercase">
                {found?.name ?? t("condition.test-number-no-name")}
              </span>
            ) : null
          }
          onChange={() => resetFrom("number")}
        >
          <NameCard
            biller={d.biller}
            answer={
              TEST_NUMBERS_WITHOUT_NAME_CHECK.includes(d.number)
                ? { kind: "test-number", nameCheckId: null }
                : nameQ.data
            }
            loading={!TEST_NUMBERS_WITHOUT_NAME_CHECK.includes(d.number) && nameQ.isPending}
            onYes={() => set({ named: true })}
            save={
              me?.signedIn && nameQ.data?.kind === "found" ? (
                <SaveBill
                  kind={kind}
                  serviceId={d.biller}
                  number={d.number}
                  variant={kind === "electricity" ? d.meterType : null}
                  verifiedName={nameQ.data.name}
                />
              ) : null
            }
            onChangeNumber={() => resetFrom("number")}
            onRetry={() => void nameQ.refetch()}
            values={numberValues(kind, d.biller ?? "", d.number, billerName, (k) =>
              t(`pay.number.title.${k}`),
            )}
          />
        </Step>
      ) : null}

      {amountOpen && d.biller ? (
        <Step
          n={4}
          title={
            spec.amount === "naira" || spec.amount === "local"
              ? t("pay.amount.title")
              : spec.amount === "count"
                ? t("pay.count.title")
                : t("pay.plan.title")
          }
          open
        >
          <div className="flex flex-col gap-5">
            {spec.amount === "naira" || spec.amount === "local" ? (
              <AmountInput
                presets={
                  spec.amount === "local"
                    ? (abroadOf(d.biller)?.presets ?? []).map((n) => BigInt(n) * 100n)
                    : kind === "airtime"
                      ? NAIRA_PRESETS_KOBO.airtime
                      : NAIRA_PRESETS_KOBO.electricity
                }
                serviceId={d.biller}
                value={d.naira}
                onChange={(v) => set({ naira: v })}
                dollars={dollars}
                minKobo={minKobo}
                problem={amountProblem}
                // asking someone else to pay: this account's balance doesn't matter
                balance={me?.signedIn && !d.asking ? me.balance : null}
              />
            ) : spec.amount === "count" ? (
              <CountInput
                plan={plans[0]}
                loading={catalogue.isPending}
                qty={d.qty}
                onQty={(qty) => set({ qty })}
                dollars={dollars}
              />
            ) : spec.amount === "jamb-plan" ? (
              <p className="amount font-display text-[20px] font-semibold tracking-[-0.02em]">
                {kobo ? naira(kobo) : "—"} <span className="text-mute">· {usd(dollars)}</span>
              </p>
            ) : (
              <Plans
                biller={d.biller}
                plans={plans}
                loading={catalogue.isPending}
                chosen={d.renew ? "renew" : d.plan}
                renew={
                  spec.amount === "tv-plan" && found?.renewalKobo
                    ? { bouquet: found.bouquet ?? "", kobo: found.renewalKobo }
                    : null
                }
                rate={rateParts}
                onPick={(code) =>
                  code === "renew"
                    ? set({ renew: true, plan: null })
                    : set({ plan: code, renew: false })
                }
              />
            )}
            {spec.contactPhone === "field" ? (
              <label className="flex flex-col gap-1.5">
                <span className="text-[14px] font-semibold">{t("pay.phone.title")}</span>
                <input
                  inputMode="numeric"
                  autoComplete="tel-national"
                  value={d.phone}
                  onChange={(e) => set({ phone: nigerianPhone(e.target.value) })}
                  className="digits h-14 rounded-md border border-input bg-card px-4 text-[17px] outline-none focus:border-ink focus:ring-3 focus:ring-ink/15"
                />
                <span className="text-body-sm text-mute">
                  {kind === "exam"
                    ? t("pay.phone.helpPins")
                    : kind === "tv"
                      ? t("pay.phone.helpTv")
                      : t("pay.phone.help")}
                </span>
              </label>
            ) : null}
            <Button
              size="lg"
              className="w-full md:w-auto md:self-start"
              disabled={!canReview}
              onClick={() => {
                if (spec.contactPhone === "field" && !isTest)
                  localStorage.setItem(PHONE_KEY, d.phone)
                if (d.asking) setAskOpen(true)
                else setReviewing(true)
              }}
            >
              {d.asking ? t("bill.ask") : t("pay.amount.review")}
            </Button>
          </div>
        </Step>
      ) : null}

      {d.biller ? (
        <Review
          open={reviewing}
          onClose={() => setReviewing(false)}
          ask={ask}
          summary={{
            number: `•••• ${askedNumber.slice(-4)}`,
            // what is being bought: the meter's type, else the plan by its readable name
            detail:
              kind === "electricity"
                ? t(`pay.summary.${d.meterType}`)
                : d.plan
                  ? planName(plans.find((p) => p.code === d.plan)?.name ?? "") || null
                  : null,
            name: found?.name ?? null,
          }}
          sms={spec.contactPhone !== "none" ? (ask.phone ?? null) : null}
        />
      ) : null}
      {d.biller && d.asking ? (
        <AskSheet
          open={askOpen}
          onClose={() => setAskOpen(false)}
          ask={ask}
          name={found?.name ?? null}
          usdNow={dollars?.toString() ?? null}
          signedIn={me?.signedIn === true}
          {...(d.saved ? { savedBillId: d.saved } : {})}
        />
      ) : null}
    </div>
  )
}

const maxOf = (a: bigint, b: bigint) => (a > b ? a : b)

function BillerSummary({ id }: { id: string }) {
  return (
    <span className="flex items-center gap-2.5">
      <BillerLogo serviceId={id} size="size-7" />
      <span className="font-semibold">{billerName(id)}</span>
    </span>
  )
}

function BillerPicker({
  kind,
  services,
  loading,
  onPick,
}: {
  kind: BillKind
  services: CatalogueService[]
  loading: boolean
  onPick: (id: string) => void
}) {
  const [query, setQuery] = useState("")
  const ids = billersOf(kind)
  const q = query.trim().toLowerCase()
  const shown = ids.filter((id) => {
    if (!q) return true
    const text = `${billerName(id)} ${kind === "electricity" ? DISCO_AREAS[id as keyof typeof DISCO_AREAS] : ""} ${tMaybe(`biller.country.${id}`) ?? ""}`
    return text.toLowerCase().includes(q)
  })
  return (
    <div className="flex flex-col gap-4">
      {kind === "electricity" || kind === "airtime-abroad" ? (
        <label className="relative">
          <span className="sr-only">{t(`pay.biller.search.${kind}`)}</span>
          <Search
            className="pointer-events-none absolute top-1/2 left-4 size-4.5 -translate-y-1/2 text-mute"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t(`pay.biller.search.${kind}`)}
            className="h-12 w-full rounded-md border border-input bg-card pr-4 pl-11 text-[16px] outline-none placeholder:text-mute focus:border-ink focus:ring-3 focus:ring-ink/15"
          />
        </label>
      ) : null}
      {shown.length === 0 ? (
        <p className="text-body-sm">{t("pay.biller.none", { query })}</p>
      ) : null}
      <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {shown.map((id) => {
          const s = services.find((x) => x.serviceId === id)
          const down = !loading && !(s?.up && s.on)
          return (
            <li key={id}>
              <button
                type="button"
                disabled={down || loading}
                onClick={() => onPick(id)}
                className={cn(
                  "flex h-full w-full flex-col items-start gap-2.5 rounded-[22px] border border-rule bg-card p-3.5 text-left transition-[border-color,box-shadow,translate] duration-200",
                  down
                    ? "opacity-50"
                    : "hover:-translate-y-0.5 hover:border-ink/20 hover:shadow-lift active:translate-y-0",
                )}
              >
                {loading ? (
                  <Skeleton className="size-12 rounded-full" />
                ) : (
                  <BillerLogo serviceId={id} size="size-12" />
                )}
                <span className="text-[15px] leading-5 font-semibold">{billerName(id)}</span>
                {down ? (
                  <span className="text-[12px] leading-4 text-mute">
                    {s && !s.on
                      ? t("pay.biller.off", { reason: s.offReason ?? t("health.state.off") })
                      : t("pay.biller.down", { biller: billerName(id) })}
                  </span>
                ) : s?.minKobo ? (
                  <span className="text-[12px] leading-4 text-mute">
                    {t("pay.amount.minimum", { amount: billAmount(s.minKobo, id) })}
                  </span>
                ) : null}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function NumberStep({
  kind,
  spec,
  d,
  set,
  plans,
  suggested,
  valid,
  onDone,
}: {
  kind: BillKind
  spec: Spec
  d: Draft
  set: (p: Partial<Draft>) => void
  plans: CataloguePlan[]
  suggested: string | null
  valid: boolean
  onDone: () => void
}) {
  const [picking, setPicking] = useState(false)
  const [touched, setTouched] = useState(false)
  const net = d.biller ? d.biller.replace(/-data$/, "") : suggested
  const needsType = spec.amount === "jamb-plan" && !d.plan
  const prefix = spec.prefix ?? null
  const localLen = prefix ? spec.digits[0] - prefix.length : 0
  return (
    <div className="flex flex-col gap-5">
      {spec.amount === "jamb-plan" ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-[14px] font-semibold">{t("pay.jamb.type")}</legend>
          <div className="flex flex-wrap gap-2">
            {plans.map((p) => (
              <Chip
                key={p.code}
                name="jamb-type"
                on={d.plan === p.code}
                onClick={() => set({ plan: p.code })}
              >
                {planName(p.name)} · {naira(p.kobo)}
              </Chip>
            ))}
          </div>
        </fieldset>
      ) : null}
      {spec.meterType ? (
        <fieldset className="grid grid-cols-2 rounded-full bg-wash p-1">
          <legend className="sr-only">{t("pay.number.title.meter")}</legend>
          {(["prepaid", "postpaid"] as const).map((m) => (
            <Radio
              key={m}
              name="meter-type"
              on={d.meterType === m}
              onPick={() => set({ meterType: m })}
              className={cn(
                "inline-flex h-10 items-center justify-center rounded-full px-5 text-[15px] font-semibold transition-colors",
                d.meterType === m
                  ? "bg-card text-ink shadow-[0_1px_2px_rgb(22_22_23/0.08)]"
                  : "text-mute hover:text-ink",
              )}
            >
              {t(`pay.number.${m}`)}
            </Radio>
          ))}
        </fieldset>
      ) : null}
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          setTouched(true)
          if (valid && d.biller && !needsType) onDone()
        }}
      >
        {prefix ? (
          // airtime abroad: the calling code stays in front; a leading 0 is dropped as people type it
          <div className="flex h-16 items-center rounded-md border border-input bg-card focus-within:border-ink focus-within:ring-3 focus-within:ring-ink/15">
            <span className="digits shrink-0 border-r border-rule px-4 text-[20px] text-mute">
              +{prefix}
            </span>
            <input
              aria-label={t(`pay.number.title.${spec.numberKind}`)}
              inputMode="numeric"
              autoComplete="tel-national"
              value={d.number.startsWith(prefix) ? d.number.slice(prefix.length) : ""}
              onChange={(e) => {
                // a pasted +254 712…, 254712… or 0712… keeps 712… (no maxLength: it cut the paste first)
                const local = localPhone(e.target.value, prefix, localLen)
                set({ number: local ? `${prefix}${local}` : "" })
              }}
              onBlur={() => setTouched(true)}
              placeholder={"0".repeat(localLen)}
              className="digits h-full min-w-0 flex-1 bg-transparent px-4 text-[24px] tracking-[0.06em] outline-none placeholder:text-second/50"
            />
          </div>
        ) : (
          <input
            aria-label={t(`pay.number.title.${spec.numberKind}`)}
            inputMode="numeric"
            autoComplete={spec.numberKind === "phone" ? "tel-national" : "off"}
            value={d.number}
            onChange={(e) => {
              set({
                // spaces, dashes and +234 come out before the length is capped (no maxLength: it cut the paste first)
                number:
                  spec.numberKind === "phone"
                    ? nigerianPhone(e.target.value)
                    : fieldDigits(e.target.value, spec.digits[1]),
                ...(spec.numberFirst ? { biller: null } : {}),
              })
            }}
            onBlur={() => setTouched(true)}
            placeholder={"0".repeat(spec.digits[1])}
            className="digits h-16 rounded-md border border-input bg-card px-5 text-[24px] tracking-[0.06em] outline-none placeholder:text-second/50 focus:border-ink focus:ring-3 focus:ring-ink/15"
          />
        )}
        <p
          className={cn(
            "text-body-sm",
            touched && d.number && !valid ? "text-danger" : "text-mute",
          )}
        >
          {touched && d.number && !valid
            ? prefix
              ? t("pay.number.abroadDigits", { n: localLen })
              : t("pay.number.digits", { min: spec.digits[0], max: spec.digits[1] })
            : prefix
              ? t("pay.number.help.abroad")
              : t(`pay.number.help.${spec.numberKind}`)}
        </p>
        {spec.numberFirst && d.number.length >= 4 && net ? (
          <div className="flex flex-wrap items-center gap-2 text-body-sm">
            <BillerLogo serviceId={net} size="size-6" />
            <span>{t("pay.network.suggested", { network: billerName(net) })}</span>
            <button
              type="button"
              onClick={() => setPicking((p) => !p)}
              className="font-medium text-ink hover:underline"
            >
              {t("pay.network.change", { network: billerName(net) })}
            </button>
          </div>
        ) : null}
        {spec.numberFirst && picking ? (
          <fieldset className="flex flex-wrap gap-2">
            <legend className="sr-only">{t("pay.network.pick")}</legend>
            {billersOf(kind).map((id) => (
              <Chip
                key={id}
                name="network"
                on={d.biller === id}
                onClick={() => {
                  set({ biller: id })
                  setPicking(false)
                }}
              >
                <BillerLogo serviceId={id} size="size-6" />
                {billerName(id)}
              </Chip>
            ))}
          </fieldset>
        ) : null}
        <Button
          type="submit"
          size="lg"
          className="mt-2 w-full md:w-auto md:self-start"
          disabled={!valid || !d.biller || needsType}
        >
          {spec.nameCheck ? t("pay.number.check") : t("pay.number.continue")}
        </Button>
      </form>
      <div className="flex flex-col gap-2 border-t border-rule pt-4">
        <p className="text-[14px] font-semibold text-mute">{t("pay.test.title")}</p>
        <ul className="flex flex-col gap-1.5">
          {spec.tests.map((tn) => (
            <li key={`${tn.number}-${tn.line}`}>
              <button
                type="button"
                disabled={!d.biller && !spec.numberFirst}
                onClick={() => {
                  const net0 = spec.numberFirst
                    ? (d.biller ?? (kind === "data" ? "mtn-data" : "mtn"))
                    : d.biller
                  set({
                    number: tn.number,
                    ...(tn.meterType ? { meterType: tn.meterType } : {}),
                    biller: net0,
                    phone: spec.contactPhone === "field" ? TEST_CONTACT_PHONE : d.phone,
                  })
                  if (net0 && !needsType) onDone()
                }}
                // phones: the number over its line, so neither wraps into three ragged lines
                className="flex w-full flex-col items-start gap-0.5 rounded-2xl border border-dashed border-input px-3.5 py-2.5 text-left transition-colors hover:bg-paper sm:flex-row sm:items-center sm:gap-3"
              >
                <span className="digits shrink-0 text-[14px] font-semibold">{tn.number}</span>
                <span className="text-body-sm text-mute text-pretty">{t(tn.line)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/** A native radio dressed as a pill or a card: arrow keys and the form semantics come with it. */
function Radio({
  name,
  on,
  onPick,
  className,
  children,
}: {
  name: string
  on: boolean
  onPick: () => void
  className?: string
  children: React.ReactNode
}) {
  return (
    <label
      className={cn(
        "cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink",
        className,
      )}
    >
      <input type="radio" name={name} checked={on} onChange={onPick} className="sr-only" />
      {children}
    </label>
  )
}

function Chip({
  name,
  on,
  onClick,
  children,
}: {
  name: string
  on: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <Radio
      name={name}
      on={on}
      onPick={onClick}
      className={cn(
        "inline-flex h-10 items-center gap-2 rounded-full px-4 text-[14px] font-semibold transition-colors",
        on ? "bg-ink text-on-ink" : "border border-rule bg-card hover:bg-paper",
      )}
    >
      {children}
    </Radio>
  )
}

export function AmountInput({
  presets,
  serviceId = null,
  value,
  onChange,
  dollars,
  minKobo,
  problem,
  balance,
  they = false,
}: {
  presets: readonly bigint[]
  value: string
  onChange: (v: string) => void
  dollars: bigint | null
  minKobo: bigint
  problem: { id: string; values: Record<string, string> } | null
  balance: string | null
  /** The asker sets an amount someone else pays. */
  they?: boolean
  /** The biller: airtime abroad's amounts are whole units of its own currency. */
  serviceId?: string | null
}) {
  const short = balance !== null && dollars !== null && BigInt(balance) < dollars
  const local = serviceId ? abroadOf(serviceId) : null
  const fmt = (k: bigint) => billAmount(k, serviceId)
  const [adding, setAdding] = useState(false)
  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col items-center gap-1.5 rounded-2xl bg-paper px-4 py-7">
        <span className="sr-only">
          {local ? t("pay.amount.labelIn", { currency: local.currency }) : t("pay.amount.label")}
        </span>
        <span className="amount flex items-baseline justify-center font-display text-money-xl">
          <span aria-hidden className={cn("text-second", local && "mr-2 text-[0.5em]")}>
            {local ? local.currency : "₦"}
          </span>
          <input
            inputMode={local ? "numeric" : "decimal"}
            value={value}
            onChange={(e) =>
              onChange(
                local
                  ? e.target.value.replace(/\D/g, "")
                  : e.target.value.replace(/[^\d.]/g, "").replace(/^(\d*\.\d{0,2}).*$/, "$1"),
              )
            }
            placeholder="0"
            style={{ width: `${Math.max(1, value.length || 1) + 0.5}ch` }}
            className="min-w-[2ch] bg-transparent text-center outline-none placeholder:text-second"
          />
        </span>
        {/* kept in the layout before there's an amount, so the keypad doesn't jump, but not drawn as an empty pill */}
        <span
          className={cn(
            "amount inline-flex rounded-full border border-rule bg-card px-3 py-1 text-[14px] font-semibold text-ink",
            !dollars && "invisible",
          )}
        >
          {dollars ? t(they ? "pay.amount.theyUsd" : "pay.amount.usd", { usd: usd(dollars) }) : " "}
        </span>
      </label>
      <div className="flex flex-wrap gap-2">
        {/* the biller's minimum leads only when it is above the first preset (Eko's ₦12,041, not airtime's ₦5) */}
        {[
          ...(minKobo > (presets[0] ?? 0n) && !presets.includes(minKobo) ? [minKobo] : []),
          ...presets.filter((k) => k >= minKobo),
        ].map((k) => (
          <button
            key={k.toString()}
            type="button"
            onClick={() => onChange(String(k / 100n))}
            className="amount h-10 rounded-full border border-rule bg-card px-4 text-[14px] font-semibold transition-colors hover:bg-paper"
          >
            {fmt(k)}
          </button>
        ))}
      </div>
      {problem ? (
        <ConditionLine
          id={problem.id}
          values={problem.values}
          field
          action={
            // the fix beside the refusal: one press sets the smallest amount the biller takes
            problem.id === "below-minimum" && minKobo > 0n ? (
              <Button variant="quiet" size="sm" onClick={() => onChange(String(minKobo / 100n))}>
                {t("pay.amount.useMin", { amount: fmt(minKobo) })}
              </Button>
            ) : undefined
          }
        />
      ) : minKobo > 0n ? (
        <p className="text-body-sm text-mute">
          {t("pay.amount.minimum", { amount: fmt(minKobo) })}
        </p>
      ) : null}
      {short && dollars ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="text-body-sm">
            {t("pay.amount.notEnough", { balance: usd(balance), total: usd(dollars) })}
          </p>
          <Button variant="quiet" size="sm" onClick={() => setAdding(true)}>
            {t("condition.not-enough-dollars.fix")}
          </Button>
        </div>
      ) : null}
      <AddMoney open={adding} onClose={() => setAdding(false)} />
    </div>
  )
}

function CountInput({
  plan,
  loading,
  qty,
  onQty,
  dollars,
}: {
  plan: CataloguePlan | undefined
  loading: boolean
  qty: number
  onQty: (n: number) => void
  dollars: bigint | null
}) {
  if (loading) return <Skeleton className="h-24 w-full rounded-2xl" />
  if (!plan) return <p className="text-body-sm">{t("pay.plan.none", { biller: "WAEC" })}</p>
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4 rounded-2xl bg-paper p-4">
        <button
          type="button"
          aria-label={t("pay.count.less")}
          disabled={qty <= 1}
          onClick={() => onQty(qty - 1)}
          className="grid size-12 place-items-center rounded-full bg-card border border-rule disabled:opacity-40"
        >
          <Minus className="size-5" aria-hidden />
        </button>
        <span aria-live="polite" className="amount font-display text-money-xl">
          {qty}
        </span>
        <button
          type="button"
          aria-label={t("pay.count.more")}
          disabled={qty >= WAEC_MAX_PINS}
          onClick={() => onQty(qty + 1)}
          className="grid size-12 place-items-center rounded-full bg-card border border-rule disabled:opacity-40"
        >
          <Plus className="size-5" aria-hidden />
        </button>
      </div>
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-body-sm tabular-nums">
        <span className="text-mute">{t("pay.count.each", { price: naira(plan.kobo) })}</span>
        <span className="font-semibold">
          {t("pay.count.total", {
            naira: naira(BigInt(plan.kobo) * BigInt(qty)),
            usd: usd(dollars),
          })}
        </span>
      </p>
    </div>
  )
}

function Plans({
  biller,
  plans,
  loading,
  chosen,
  renew,
  rate,
  onPick,
}: {
  biller: string
  plans: CataloguePlan[]
  loading: boolean
  chosen: string | null
  renew: { bouquet: string; kobo: string } | null
  rate: { scaled: bigint; decimals: number } | null
  onPick: (code: string) => void
}) {
  const [all, setAll] = useState(false)
  const [query, setQuery] = useState("")
  if (loading)
    return (
      <div className="grid gap-2.5 sm:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-20 rounded-[22px]" />
        ))}
      </div>
    )
  if (plans.length === 0 && !renew)
    return <p className="text-body-sm">{t("pay.plan.none", { biller: billerName(biller) })}</p>
  const q = query.trim().toLowerCase()
  const matching = q ? plans.filter((p) => p.name.toLowerCase().includes(q)) : plans
  const list = all || q ? matching : matching.slice(0, 8)
  const dollars = (k: string) => (rate && BigInt(k) > 0n ? usd(usdForKobo(BigInt(k), rate)) : "")
  return (
    <div className="flex flex-col gap-3">
      {plans.length > 8 ? (
        <label className="relative">
          <span className="sr-only">{t("pay.plan.search", { count: plans.length })}</span>
          <Search
            className="pointer-events-none absolute top-1/2 left-4 size-4.5 -translate-y-1/2 text-mute"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("pay.plan.search", { count: plans.length })}
            className="h-12 w-full rounded-md border border-input bg-card pr-4 pl-11 text-[16px] outline-none placeholder:text-mute focus:border-ink focus:ring-3 focus:ring-ink/15"
          />
        </label>
      ) : null}
      <fieldset className="grid gap-2.5 sm:grid-cols-2">
        <legend className="sr-only">{t("pay.plan.title")}</legend>
        {renew ? (
          <div className="sm:col-span-2">
            <PlanCard
              on={chosen === "renew"}
              onClick={() => onPick("renew")}
              title={t("pay.plan.renew", { bouquet: renew.bouquet, biller: billerName(biller) })}
              kobo={renew.kobo}
              usdText={dollars(renew.kobo)}
            />
          </div>
        ) : null}
        {list.map((p) => (
          <div key={p.code}>
            <PlanCard
              on={chosen === p.code}
              onClick={() => onPick(p.code)}
              title={planName(p.name)}
              kobo={p.kobo}
              usdText={dollars(p.kobo)}
            />
          </div>
        ))}
      </fieldset>
      {plans.length > 8 && !all ? (
        <Button variant="quiet" size="sm" className="self-start" onClick={() => setAll(true)}>
          {t("pay.plan.more", { count: plans.length - 8 })}
        </Button>
      ) : null}
    </div>
  )
}

function PlanCard({
  on,
  onClick,
  title,
  kobo,
  usdText,
}: {
  on: boolean
  onClick: () => void
  title: string
  kobo: string
  usdText: string
}) {
  return (
    <Radio
      name="plan"
      on={on}
      onPick={onClick}
      className={cn(
        "flex h-full w-full flex-col gap-1 rounded-[22px] border p-4 text-left transition-[background-color,border-color,box-shadow]",
        on ? "border-ink bg-card ring-1 ring-ink" : "border-rule bg-card hover:bg-paper",
      )}
    >
      <span className="text-body-sm leading-5 font-medium text-pretty">{title}</span>
      <span className="amount font-display text-[18px] font-semibold tracking-[-0.02em]">
        {naira(kobo)} <span className="text-[14px] font-medium text-mute">{usdText}</span>
      </span>
    </Radio>
  )
}

/** A number abroad as people read it: "+233 240 000 000". */
function abroadNumber(number: string, prefix: string): string {
  const local = number.slice(prefix.length).replace(/(\d{3})(?=\d)/g, "$1 ")
  return `+${prefix} ${local}`
}
