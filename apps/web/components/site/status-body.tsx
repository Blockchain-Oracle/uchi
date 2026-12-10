import {
  AEVUM_EXPLORER_URL,
  BILL_KINDS,
  type BillerId,
  CARD_DECIDE_MS,
  CARD_HOLD_TIMING,
  UCHI_CONTRACTS,
} from "@uchi/config"
import { formatUsd } from "@uchi/core"
import { localeTag, type MessageKey, t, tMaybe } from "@uchi/i18n"
import type { StatusSnapshot } from "@uchi/services"
import { ArrowUpRight, Check, Pause, TriangleAlert } from "lucide-react"
import { LogoStack } from "@/components/coin"
import { BillerLogo, billerName } from "@/components/ui/biller"
import { HealthPill } from "@/components/ui/health-pill"
import { LiveDot } from "@/components/ui/panel"
import { cn } from "@/lib/app/cn"
import { duration, shortAddress } from "@/lib/app/format"
import { BILLER_LOGO } from "@/lib/biller-logos"

type Biller = StatusSnapshot["billers"][number]

/** A time on the server (which runs in UTC) as Lagos reads it, with its zone: "13:51 UTC+1". */
const lagosClock = (at: string) =>
  new Intl.DateTimeFormat(localeTag(), {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Africa/Lagos",
    timeZoneName: "short",
  }).format(new Date(at))

/** The top line: what someone needs to know first, from the worst thing that's true now. */
function band(s: StatusSnapshot): {
  tone: "ok" | "warn" | "stop"
  title: string
  line: string
  why: string | null
} {
  if (s.paying.paused)
    return {
      tone: "stop",
      title: t(s.paying.onChain ? "health.band.paying.chain" : "health.band.paying"),
      line: t("health.band.paying.line"),
      why: s.paying.reason,
    }
  const [failing, other] = s.providers
  if (failing) {
    const since = lagosClock(failing.since)
    // with Paybeta selling electricity and airtime, one provider failing takes down only what it sells
    const some = s.secondProvider && !other
    return {
      tone: "stop",
      title: other
        ? t("health.band.providers.both")
        : t("health.band.provider", { provider: failing.name }),
      line: some
        ? t(
            failing.name === "VTpass"
              ? "health.band.provider.line.VTpass"
              : "health.band.provider.line.Paybeta",
            { since },
          )
        : t("health.band.provider.line", { since }),
      why: null,
    }
  }
  if (s.cardPurchases.paused)
    return {
      tone: "stop",
      title: t("health.band.card"),
      line: t("health.band.card.line"),
      why: s.cardPurchases.reason,
    }
  const trouble = s.billers.filter(
    (b) => b.state === "slow" || b.state === "down" || b.state === "off",
  )
  const [first] = trouble
  if (first) {
    const title =
      trouble.length > 1
        ? t("health.band.slowMany", { count: trouble.length })
        : t(
            first.state === "down"
              ? "health.band.down"
              : first.state === "off"
                ? "health.band.off"
                : "health.band.slow",
            { biller: billerName(first.serviceId) },
          )
    return {
      tone: "warn",
      title,
      line: t(
        trouble.length > 1
          ? "health.band.billersMany.line"
          : first.state === "off"
            ? "health.band.off.line"
            : "health.band.billers.line",
      ),
      why: trouble.length === 1 ? first.offReason : null,
    }
  }
  if (s.billers.every((b) => b.state === "quiet"))
    return {
      tone: "ok",
      title: t("health.band.quiet"),
      line: t("health.band.quiet.line"),
      why: null,
    }
  return { tone: "ok", title: t("health.band.ok"), line: t("health.band.ok.line"), why: null }
}

const BAND_TONE = {
  ok: { box: "bg-delivered-surface text-delivered", Icon: Check },
  warn: { box: "bg-warning-surface text-warning", Icon: TriangleAlert },
  stop: { box: "bg-danger-surface text-danger", Icon: Pause },
} as const

function Band({ s }: { s: StatusSnapshot }) {
  const b = band(s)
  const { box, Icon } = BAND_TONE[b.tone]
  return (
    <section className={cn("flex items-start gap-3 rounded-2xl p-5", box)} aria-live="polite">
      <span className="mt-px grid size-6 shrink-0 place-items-center rounded-full ring-2 ring-current">
        <Icon className="size-3.5" strokeWidth={3} aria-hidden />
      </span>
      <div className="min-w-0">
        <h2 className="text-[17px] leading-6 font-semibold">{b.title}</h2>
        <p className="mt-0.5 text-body-sm opacity-85">{b.line}</p>
        {b.why ? (
          <p className="mt-1 text-body-sm font-medium">{t("health.band.why", { reason: b.why })}</p>
        ) : null}
      </div>
    </section>
  )
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-2xl bg-wash p-4">
      <p className="text-body-sm text-mute">{label}</p>
      <p className="mt-1 font-display text-[30px] leading-none font-semibold tracking-[-0.045em] tabular-nums sm:text-[34px]">
        {value}
      </p>
      <p className="mt-2 text-[12px] leading-4 text-mute">{sub}</p>
    </div>
  )
}

function Tiles({ s }: { s: StatusSnapshot }) {
  const e = s.escrow
  const none = e.deliveredToday + e.backToday === 0
  return (
    <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label={t("health.tile.today")}>
      <Tile
        label={t("health.tile.held")}
        value={formatUsd(BigInt(e.heldNowUsd))}
        sub={
          e.heldNow === 1
            ? t("health.tile.held.one")
            : t("health.tile.held.sub", { count: e.heldNow })
        }
      />
      <Tile
        label={t("health.tile.delivered")}
        value={String(e.deliveredToday)}
        sub={t("health.tile.today")}
      />
      <Tile
        label={t("health.tile.back")}
        value={String(e.backToday)}
        sub={t("health.tile.back.sub")}
      />
      <Tile
        label={t("health.tile.median")}
        value={e.medianDeliverS === null ? "–" : duration(e.medianDeliverS * 1000)}
        sub={none ? t("health.tile.none") : t("health.tile.median.sub")}
      />
    </section>
  )
}

/** The last answers as ticks, oldest left (OpenAI's status bars, per answer instead of per day). */
function Strip({ recent }: { recent: boolean[] }) {
  if (!recent.length) return null
  return (
    <span className="flex items-end gap-[3px]" aria-hidden>
      {recent.map((ok, i) => (
        <span
          key={i}
          className={cn("h-3.5 w-1 rounded-[2px]", ok ? "bg-delivered" : "bg-danger")}
        />
      ))}
    </span>
  )
}

function BillerRow({ b }: { b: Biller }) {
  const sub =
    b.state === "off"
      ? b.offReason
      : b.state === "quiet"
        ? t("health.quiet.line")
        : [
            t("health.answers", { good: b.good, failing: b.failing }),
            b.medianMs === null ? null : t("health.median", { time: duration(b.medianMs) }),
          ]
            .filter(Boolean)
            .join(" · ")
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
      <BillerLogo serviceId={b.serviceId} size="size-8" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold">{billerName(b.serviceId)}</p>
        {sub ? <p className="text-[13px] leading-5 text-mute">{sub}</p> : null}
      </div>
      <div className="flex items-center gap-3 max-sm:order-last max-sm:w-full max-sm:pl-11">
        <Strip recent={b.recent} />
      </div>
      <HealthPill state={b.state} />
    </li>
  )
}

/** A kind's billers nobody paid in the window, folded into one row: their logos, every name, and why they're quiet. */
function QuietRow({ billers }: { billers: Biller[] }) {
  // one disc per logo: MTN sells in four countries under one mark
  const all = [...new Set(billers.flatMap((b) => BILLER_LOGO[b.serviceId as BillerId] ?? []))]
  const logos = all.slice(0, 4)
  return (
    <li className="flex items-center gap-3 py-3">
      <LogoStack
        logos={logos}
        more={all.length > logos.length ? `+${all.length - logos.length}` : undefined}
        size="size-8"
        overlap="-ml-2.5"
      />
      <div className="min-w-0 flex-1">
        <p className="text-[14px] leading-5 font-medium text-pretty">
          {billers.map((b) => billerName(b.serviceId)).join(", ")}
        </p>
        <p className="text-[13px] leading-5 text-mute">{t("health.quiet.line")}</p>
      </div>
      <HealthPill state="quiet" />
    </li>
  )
}

function Billers({ s }: { s: StatusSnapshot }) {
  return (
    <section aria-labelledby="billers" className="rounded-xl border border-rule bg-card p-5 sm:p-6">
      <h2 id="billers" className="font-display text-section-title">
        {t("health.billers")}
      </h2>
      <p className="mt-1 text-body-sm text-mute">{t("health.billers.line")}</p>
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-mute">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-1 rounded-[2px] bg-delivered" aria-hidden />
          {t("health.legend.good")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-1 rounded-[2px] bg-danger" aria-hidden />
          {t("health.legend.bad")}
        </span>
      </p>
      {BILL_KINDS.map((kind) => {
        const rows = s.billers.filter((b) => b.kind === kind)
        if (!rows.length) return null
        const active = rows.filter((b) => b.state !== "quiet")
        const quiet = rows.filter((b) => b.state === "quiet")
        return (
          <div key={kind} className="mt-5">
            <p className="label text-mute">{t(`kind.${kind}` as MessageKey)}</p>
            <ul className="divide-y divide-rule">
              {active.map((b) => (
                <BillerRow key={b.serviceId} b={b} />
              ))}
              {quiet.length ? <QuietRow billers={quiet} /> : null}
            </ul>
          </div>
        )
      })}
    </section>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-body-sm text-mute">{label}</p>
      <p className="mt-0.5 font-display text-[26px] leading-tight font-semibold tracking-[-0.04em] tabular-nums">
        {value}
      </p>
    </div>
  )
}

function CardFacts({ s }: { s: StatusSnapshot }) {
  const { hour, timing, gateway } = s.card
  const declined = Object.entries(hour.declined)
  const declinedCount = declined.reduce((a, [, n]) => a + n, 0)
  return (
    <section aria-labelledby="card" className="rounded-xl border border-rule bg-card p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 id="card" className="font-display text-section-title">
          {t("health.card")}
        </h2>
        <span
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold",
            gateway.answering
              ? "bg-delivered-surface text-delivered"
              : "bg-danger-surface text-danger",
          )}
        >
          {gateway.answering ? <LiveDot /> : <TriangleAlert className="size-3.5" aria-hidden />}
          {t(gateway.answering ? "health.card.answering" : "health.card.notAnswering")}
        </span>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-4">
        <Fact
          label={t("health.card.median")}
          value={duration(timing.medianMs ?? CARD_HOLD_TIMING.medianMs)}
        />
        <Fact
          label={t("health.card.worst")}
          value={duration(timing.worstMs ?? CARD_HOLD_TIMING.worstMs)}
        />
      </div>
      <p className="mt-2 text-[13px] leading-5 text-mute">
        {timing.count && timing.since
          ? t("health.card.sample", {
              count: timing.count,
              since: new Intl.DateTimeFormat(localeTag(), {
                day: "numeric",
                month: "short",
                timeZone: "Africa/Lagos",
              }).format(new Date(timing.since)),
            })
          : t("health.card.sampleNone", {
              median: duration(CARD_HOLD_TIMING.medianMs),
              runs: CARD_HOLD_TIMING.runs,
            })}
      </p>
      <div className="mt-4 border-t border-rule pt-4">
        <p className="label text-mute">{t("health.card.hour")}</p>
        <p className="mt-1 text-body-sm">
          {hour.approved + declinedCount === 0
            ? t("health.card.noneHour")
            : [
                t("health.card.approved", { count: hour.approved }),
                declinedCount
                  ? t("health.declinedCount", {
                      count: declinedCount,
                      reasons: declined
                        .map(
                          ([r, n]) =>
                            `${tMaybe(`health.declined.${r}`) ?? t("health.declined.other")} (${n})`,
                        )
                        .join(", "),
                    })
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
        </p>
        <p className="mt-3 flex items-center gap-2 text-body-sm font-semibold">
          {s.cardPurchases.paused ? (
            <Pause className="size-4 text-danger" aria-hidden />
          ) : (
            <Check className="size-4 text-delivered" aria-hidden />
          )}
          {t(s.cardPurchases.paused ? "health.card.paused" : "health.card.on")}
        </p>
        <p className="mt-2 text-[13px] leading-5 text-mute">
          {t("health.card.budget", { budget: duration(CARD_DECIDE_MS) })}
        </p>
      </div>
    </section>
  )
}

function ChainFacts({ s }: { s: StatusSnapshot }) {
  const c = s.chain
  return (
    <section aria-labelledby="aevum" className="rounded-xl border border-rule bg-card p-5 sm:p-6">
      <h2 id="aevum" className="font-display text-section-title">
        {t("health.chain")}
      </h2>
      {c.meanGapMs === null ? (
        <p className="mt-2 text-body-sm text-mute">{t("health.chain.unknown")}</p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-4">
            <Fact label={t("health.chain.gap")} value={duration(c.meanGapMs)} />
            <Fact
              label={t("health.chain.head")}
              value={t("health.chain.ago", { time: duration(c.headAgeMs) })}
            />
          </div>
          <p className="mt-2 text-[13px] leading-5 text-mute">{t("health.chain.line")}</p>
        </>
      )}
    </section>
  )
}

const CONTRACTS = [
  "billEscrow",
  "cardHolds",
  "allowances",
  "invoices",
  "invoiceInboxes",
  "accountFactory",
] as const

function Contracts() {
  return (
    <section
      aria-labelledby="contracts"
      className="rounded-xl border border-rule bg-card p-5 sm:p-6"
    >
      <h2 id="contracts" className="font-display text-section-title">
        {t("health.contracts")}
      </h2>
      <p className="mt-1 text-body-sm text-mute">{t("health.contracts.line")}</p>
      <ul className="mt-3 divide-y divide-rule">
        {CONTRACTS.map((k) => (
          <li key={k}>
            <a
              href={`${AEVUM_EXPLORER_URL}/address/${UCHI_CONTRACTS[k].address}`}
              target="_blank"
              rel="noopener"
              className="flex items-center justify-between gap-3 py-2.5 hover:text-ink"
            >
              <span className="text-body-sm font-medium">{t(`health.contract.${k}`)}</span>
              <span className="inline-flex items-center gap-1 font-mono text-[12px] text-mute">
                {shortAddress(UCHI_CONTRACTS[k].address)}
                <ArrowUpRight className="size-3.5" aria-hidden />
                <span className="sr-only">{t("nav.newTab")}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Everything `/status` shows, on paper: the band, the escrow's tiles, the billers, then the card and Aevum. */
export function StatusBody({ s, now }: { s: StatusSnapshot; now: number }) {
  const age = Math.max(0, now - new Date(s.readAt).getTime())
  return (
    <div className="flex flex-col gap-4">
      <Band s={s} />
      <Tiles s={s} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Billers s={s} />
        <div className="flex flex-col gap-4">
          <CardFacts s={s} />
          <ChainFacts s={s} />
          <Contracts />
        </div>
      </div>
      <p className="text-center text-[13px] text-mute">
        {t("health.read", { time: duration(Math.max(1000, age)) })}
      </p>
    </div>
  )
}
