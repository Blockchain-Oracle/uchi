"use client"
import { useQuery } from "@tanstack/react-query"
import type { LinkView, Preview, TapView } from "@uchi/api"
import { type BillKind, NAIRA_PRESETS_KOBO } from "@uchi/config"
import { parseNaira, usdForKobo } from "@uchi/core"
import { t } from "@uchi/i18n"
import { BadgeCheck, Flag, Send, ShieldCheck } from "lucide-react"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { AmountInput } from "@/components/app/pay/flow"
import { planName, specFor } from "@/components/app/pay/spec"
import { billerName } from "@/components/ui/biller"
import { Button } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { Skeleton } from "@/components/ui/panel"
import { TestNetworkChip } from "@/components/ui/qday"
import { Sheet } from "@/components/ui/sheet"
import { When } from "@/components/ui/when"
import { useHref } from "@/lib/app/base"
import { api, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { naira, usd } from "@/lib/app/format"
import { BillCard } from "./bill-card"
import { Payable } from "./pay-link"

type Stop = { id: string; values: Record<string, string> }

/**
 * A tap sticker as whoever taps it sees it (flows/tap-sticker.md): who made it, the bill with its name checked just
 * now, whether they paid it before, the amount, then Face ID or a wallet through a link the sticker makes. Turned
 * off, pointing nowhere or registered to someone else now, nothing is payable.
 */
export function TapPage({ initial }: { initial: TapView }) {
  const tap = initial
  const bill = tap.bill
  const kind = (bill?.kind ?? "electricity") as BillKind
  const numberKind = t(
    `pay.number.title.${specFor(kind, bill?.serviceId ?? null).numberKind}`,
  ).toLowerCase()
  const [link, setLink] = useState<LinkView | null>(null)

  return (
    <div className="flex flex-col gap-5 pb-6">
      <h1 className="sr-only">{t("t.title")}</h1>
      {tap.state !== "active" ? (
        <p
          role="status"
          className={cn(
            "rounded-2xl px-4 py-3.5 text-[15px] font-medium",
            tap.state === "name_changed" ? "bg-warning-surface text-warning" : "bg-wash text-ink",
          )}
        >
          {tap.state === "revoked"
            ? t("t.revoked")
            : tap.state === "orphaned"
              ? t("t.orphaned")
              : t("t.nameChanged", { numberKind })}
        </p>
      ) : null}
      <MadeBy tap={tap} />
      {bill && tap.state === "active" ? (
        link ? (
          <Paying link={link} onBack={() => setLink(null)} />
        ) : (
          <Amount tap={tap} onLink={setLink} numberKind={numberKind} />
        )
      ) : bill ? (
        <BillCard
          serviceId={bill.serviceId}
          kind={bill.kind}
          name={null}
          last4={bill.numberLast4}
          money={naira(tap.presetKobo ?? "0")}
          className="opacity-60"
        />
      ) : null}
      {tap.viewer.owner && tap.savedBillId && tap.state === "active" ? (
        <AskFamily savedBillId={tap.savedBillId} />
      ) : null}
      <p className="flex gap-2.5 text-[14px] text-mute">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-delivered" aria-hidden />
        {t("p.promise")}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TestNetworkChip mark />
        <Report id={tap.id} />
      </div>
    </div>
  )
}

function MadeBy({ tap }: { tap: TapView }) {
  return (
    <section className="flex flex-col gap-2.5">
      <p className="label text-mute">{t("t.madeBy")}</p>
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center rounded-full bg-ink font-display text-[17px] font-semibold text-on-ink"
        >
          {tap.madeBy.trim().charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0">
          <p className="truncate font-display text-[22px] font-semibold tracking-[-0.03em]">
            {tap.madeBy}
          </p>
          <p className="text-[13px] text-mute">
            {t("t.made")} <When at={tap.createdAt} />
          </p>
        </div>
      </div>
    </section>
  )
}

/** The amount (the sticker's own, a keypad, the decoder's renewal or a plan), then Continue makes the tap's link. */
function Amount({
  tap,
  onLink,
  numberKind,
}: {
  tap: TapView
  onLink: (l: LinkView) => void
  numberKind: string
}) {
  const bill = tap.bill as NonNullable<TapView["bill"]>
  const kind = bill.kind as BillKind
  const keypad = !tap.presetKobo && (kind === "electricity" || kind === "airtime")
  const [typed, setTyped] = useState("")
  const [plan, setPlan] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [stop, setStop] = useState<Stop | null>(null)
  const catalogue = useQuery({
    queryKey: keys.catalogue(kind),
    queryFn: () => api.catalogue(kind),
    staleTime: 60_000,
  })
  const rate = useQuery({ queryKey: keys.rate, queryFn: api.rate, staleTime: 30_000 })
  const service = catalogue.data?.services.find((s) => s.serviceId === bill.serviceId)
  const plans = (catalogue.data?.plans ?? []).filter((p) => p.serviceId === bill.serviceId)

  const kobo: bigint | null = tap.presetKobo
    ? BigInt(tap.presetKobo)
    : keypad
      ? parseNaira(typed)
      : kind === "tv"
        ? tap.renewKobo
          ? BigInt(tap.renewKobo)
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
        ? { id: "below-minimum", values: { min: naira(minKobo) } }
        : maxKobo && kobo > maxKobo
          ? {
              id: "above-maximum",
              values: { biller: billerName(bill.serviceId), max: naira(maxKobo) },
            }
          : null
      : null
  const ready = kobo !== null && kobo > 0n && !problem && (kind !== "data" || plan !== null)

  const go = async () => {
    setBusy(true)
    setStop(null)
    try {
      const r = await api.tapLink(
        tap.id,
        kind === "data" ? { plan: plan ?? "" } : { kobo: kobo?.toString() ?? "" },
      )
      if (r.kind === "link") onLink(r.link)
      else setStop({ id: r.id, values: r.values })
    } catch {
      setStop({ id: "network", values: {} })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <BillCard
        serviceId={bill.serviceId}
        kind={bill.kind}
        name={bill.nameMasked}
        last4={bill.numberLast4}
        money={dollars ? `≈ ${usd(dollars)}` : kobo ? naira(kobo) : naira(0n)}
        under={
          <>
            {dollars && kobo ? `${naira(kobo)} · ` : ""}
            {bill.checked ? t("t.checkedNow") : t("t.notChecked")}
          </>
        }
      />
      {tap.paidBefore ? (
        <p className="flex items-center gap-2 text-[14px] font-medium text-delivered">
          <BadgeCheck className="size-4" aria-hidden />
          {t("p.paidBefore", { numberKind })}
        </p>
      ) : tap.viewer.signedIn ? (
        <p className="text-[14px] text-mute">{t("p.firstTime", { numberKind })}</p>
      ) : null}
      {keypad ? (
        <section className="flex flex-col gap-3">
          <p className="text-[15px] font-semibold">{t("t.amount")}</p>
          <AmountInput
            presets={
              kind === "airtime" ? NAIRA_PRESETS_KOBO.airtime : NAIRA_PRESETS_KOBO.electricity
            }
            value={typed}
            onChange={setTyped}
            dollars={dollars}
            minKobo={minKobo}
            problem={problem}
            balance={null}
          />
        </section>
      ) : kind === "tv" ? (
        <p className="text-[15px] text-mute">{t("t.renew")}</p>
      ) : kind === "data" ? (
        <section className="flex flex-col gap-3">
          <p className="text-[15px] font-semibold">{t("t.plan")}</p>
          {catalogue.isPending ? (
            <Skeleton className="h-28 w-full rounded-2xl" />
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {plans.slice(0, 12).map((p) => (
                <li key={p.code}>
                  <button
                    type="button"
                    aria-pressed={plan === p.code}
                    onClick={() => setPlan(p.code)}
                    className={cn(
                      "flex w-full items-center justify-between gap-3 rounded-2xl border bg-card px-4 py-3 text-left",
                      plan === p.code
                        ? "border-ink ring-3 ring-ink/15"
                        : "border-rule hover:border-ink/40",
                    )}
                  >
                    <span className="min-w-0 truncate text-[15px] font-medium">
                      {planName(p.name)}
                    </span>
                    <span className="digits shrink-0 text-[14px] text-mute">{naira(p.kobo)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
      {stop ? <ConditionLine id={stop.id} values={stop.values} /> : null}
      <Button size="lg" className="w-full" busy={busy} disabled={!ready} onClick={() => void go()}>
        {t("t.continue")}
      </Button>
    </>
  )
}

/** The tap's own link, paid here: its price held for the payer, Face ID or a wallet, then its page. */
function Paying({ link, onBack }: { link: LinkView; onBack: () => void }) {
  const router = useRouter()
  const href = useHref()
  const pv = useQuery({
    queryKey: ["link-preview", link.id, link.state],
    queryFn: () => api.linkPreview(link.id),
    refetchInterval: 45_000,
    staleTime: 30_000,
    retry: false,
  })
  const [fresh, setFresh] = useState<Preview | null>(null)
  const preview = fresh ?? (pv.data?.kind === "preview" ? pv.data.preview : null)
  const stop = pv.data && pv.data.kind === "condition" ? pv.data : null
  return (
    <>
      <BillCard
        serviceId={link.bill.serviceId}
        kind={link.bill.kind}
        name={link.bill.nameMasked}
        last4={link.bill.numberLast4}
        plan={link.bill.plan}
        money={preview ? usd(preview.usd) : <Skeleton className="h-10 w-36" />}
        under={
          preview ? t("p.rate", { naira: naira(preview.kobo), rate: preview.rate.text }) : null
        }
      />
      {stop ? (
        <ConditionLine id={stop.id} values={stop.values} />
      ) : (
        <Payable
          link={link}
          preview={preview}
          onPreview={setFresh}
          onSent={() => router.push(href(`/p/${link.id}`))}
        />
      )}
      <Button variant="plain" className="w-fit" onClick={onBack}>
        {t("app.back")}
      </Button>
    </>
  )
}

/** The sticker's owner: ask family abroad to pay it, from the saved bill (the number never reaches this page). */
function AskFamily({ savedBillId }: { savedBillId: string }) {
  const router = useRouter()
  const href = useHref()
  const [busy, setBusy] = useState(false)
  return (
    <Button
      variant="quiet"
      className="w-full"
      busy={busy}
      onClick={async () => {
        setBusy(true)
        try {
          const { bill } = await api.savedBill(savedBillId)
          const q = new URLSearchParams({
            biller: bill.serviceId,
            number: bill.number,
            ...(bill.variant ? { variant: bill.variant } : {}),
            ok: "1",
            ask: "1",
            saved: bill.id,
          })
          router.push(`${href(`/pay/${bill.kind}`)}?${q}`)
        } finally {
          setBusy(false)
        }
      }}
    >
      <Send className="size-4" aria-hidden />
      {t("t.ask")}
    </Button>
  )
}

/** Report this sticker: flagged for review; it keeps working until someone looks (D-S04-9). */
function Report({ id }: { id: string }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  if (done) return <p className="text-[14px] font-semibold text-mute">{t("t.reported")}</p>
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 text-[14px] font-semibold text-mute underline-offset-4 hover:text-ink hover:underline"
      >
        <Flag className="size-3.5" aria-hidden />
        {t("t.report")}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={t("t.report.title")} locked={busy}>
        <div className="flex flex-col gap-4">
          <p className="text-[15px] text-body">{t("t.report.body")}</p>
          <Button
            size="lg"
            className="w-full"
            busy={busy}
            onClick={async () => {
              setBusy(true)
              await api.reportSticker(id).catch(() => undefined)
              setBusy(false)
              setOpen(false)
              setDone(true)
            }}
          >
            {t("t.report.send")}
          </Button>
        </div>
      </Sheet>
    </>
  )
}
