"use client"
import { useQueryClient } from "@tanstack/react-query"
import type { AgentAllowanceView, ConnectBill, ConnectView } from "@uchi/api"
import { parseUsd } from "@uchi/core"
import { t } from "@uchi/i18n"
import { BadgeCheck, BotMessageSquare, Fingerprint, Plus, ShieldAlert } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useId, useState } from "react"
import { Money, Pick, suggested, Toggle } from "@/components/app/card/new-card"
import { useMe } from "@/components/app/providers"
import { Last4 } from "@/components/ui/bill-line"
import { BillerLogo } from "@/components/ui/biller"
import { Button } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { Label } from "@/components/ui/panel"
import { allowanceSentence, appLogo, signAllowance, type Terms, termsOf } from "@/lib/app/allowance"
import { useHref } from "@/lib/app/base"
import { shortDate } from "@/lib/app/card"
import { api, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { usd } from "@/lib/app/format"
import { signIn, useMethodName } from "@/lib/app/passkey"
import { AddBill } from "./add-bill"

const PERIODS = ["day", "week", "30d"] as const
const ENDS = [7, 30, 90] as const
const KINDS = [0, 1, 2, 3, 4] as const

type App = { appName: string; label: string; verified: boolean }
type Problem = { id: string; values: Record<string, string> }

/**
 * /connect (flows/allowance.md § Connect and grant): who is asking, then the sentence built as the person chooses
 * (which saved bills, the limit, the period, the end, a card of its own), read back, and one Face ID that approves the
 * dollars and puts the allowance on Aevum. Or read only, or not now. With `?grant=`, the same chooser changes it.
 */
export function ConnectPage({
  view,
  error,
  wrongBrowser,
}: {
  view: ConnectView | null
  error: string | null
  wrongBrowser: boolean
}) {
  const me = useMe().data
  if (error)
    return (
      <Ended
        title={t("connect.error.title")}
        line={`${t(`connect.error.${error}` as never)} ${t("connect.error.again")}`}
      />
    )
  if (!view || (!view.request && !view.grant))
    return <Ended title={t("connect.expired.title")} line={t("condition.connect-expired")} />
  const app: App = view.request ?? (view.grant as App)
  const changing = !view.request
  return (
    <div className="mx-auto flex w-full max-w-[1080px] flex-col gap-6 lg:gap-8">
      <AppHeader app={app} changing={changing} />
      {!me?.signedIn ? (
        <SignInBlock app={app} />
      ) : (
        <Decide view={view} app={app} wrongBrowser={wrongBrowser} />
      )}
    </div>
  )
}

function Ended({ title, line }: { title: string; line: string }) {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-start gap-3 py-10">
      <span className="grid size-12 place-items-center rounded-full bg-wash">
        <ShieldAlert className="size-5" aria-hidden />
      </span>
      <h1 className="font-display text-page-title text-balance">{title}</h1>
      <p className="text-body-md text-mute text-pretty">{line}</p>
    </div>
  )
}

export function AppMark({ app, size = "size-14" }: { app: App; size?: string }) {
  const logo = appLogo(app)
  return logo ? (
    <span
      className={cn(size, "grid shrink-0 place-items-center rounded-2xl bg-card ring-1 ring-rule")}
    >
      <img src={logo} alt="" className="size-[58%]" />
    </span>
  ) : (
    // an app that named itself gets a plain AI-app glyph, never a letter (a "U" beside uchi reads as Uchi's own mark)
    <span
      className={cn(size, "grid shrink-0 place-items-center rounded-2xl bg-wash text-ink")}
      aria-hidden
    >
      <BotMessageSquare className="size-[45%]" strokeWidth={1.75} />
    </span>
  )
}

function AppHeader({ app, changing }: { app: App; changing: boolean }) {
  return (
    <header className="flex items-start gap-4">
      <AppMark app={app} />
      <div className="min-w-0">
        <h1 className="font-display text-page-title text-balance">
          {changing
            ? t("connect.title.change", { app: app.appName })
            : t("connect.title.pay", { app: app.appName })}
        </h1>
        <p className="mt-1.5 flex items-center gap-1.5 text-body-sm text-mute">
          {app.verified ? (
            <BadgeCheck className="size-4 shrink-0 text-delivered" aria-hidden />
          ) : (
            <ShieldAlert className="size-4 shrink-0" aria-hidden />
          )}
          <span className="min-w-0 text-pretty">
            {app.verified
              ? t("connect.checked", { label: app.label })
              : t("connect.unchecked", { label: app.label })}
          </span>
        </p>
      </div>
    </header>
  )
}

function SignInBlock({ app }: { app: App }) {
  const router = useRouter()
  const href = useHref()
  const qc = useQueryClient()
  const method = useMethodName()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const next =
    typeof window === "undefined"
      ? "/connect"
      : `${window.location.pathname}${window.location.search}`
  return (
    <section className="max-w-xl rounded-xl border border-rule bg-card p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-wash">
          <Fingerprint className="size-5" aria-hidden />
        </span>
        <p className="text-body-md text-pretty">
          {t("connect.signIn.lead", { app: app.appName, method })}
        </p>
      </div>
      <Button
        size="lg"
        className="mt-5 w-full"
        busy={busy}
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          setNote(null)
          const r = await signIn()
          setBusy(false)
          if (r.ok) {
            qc.setQueryData(keys.me, r.value)
            router.refresh()
          } else
            setNote(
              r.reason === "cancelled"
                ? t("signin.cancelled")
                : r.reason === "unsupported"
                  ? t("signin.unsupportedHelp")
                  : t("signin.failed"),
            )
        }}
      >
        {busy ? t("signin.waiting", { method }) : t("signin.button", { method })}
      </Button>
      {note ? <p className="mt-3 text-body-sm text-mute">{note}</p> : null}
      <Link
        href={href(`/sign-in?next=${encodeURIComponent(next.replace(/^\/app(?=\/)/, ""))}`)}
        className="mt-4 inline-block text-body-sm font-semibold underline-offset-4 hover:underline"
      >
        {t("connect.signIn.new")}
      </Link>
    </section>
  )
}

/** Signed in: Keep (the same app's live allowance), or choose, read back and allow. */
function Decide({
  view,
  app,
  wrongBrowser,
}: {
  view: ConnectView
  app: App
  wrongBrowser: boolean
}) {
  const live = view.grant?.allowance?.state === "active" ? view.grant.allowance : null
  const [changing, setChanging] = useState(!view.request)
  if (view.request && live && !changing)
    return (
      <Keep
        requestId={view.request.id}
        app={app}
        live={live}
        wrongBrowser={wrongBrowser}
        onChange={() => setChanging(true)}
      />
    )
  return <Chooser view={view} app={app} live={live} wrongBrowser={wrongBrowser} />
}

function Keep({
  requestId,
  app,
  live,
  wrongBrowser,
  onChange,
}: {
  requestId: string
  app: App
  live: AgentAllowanceView
  wrongBrowser: boolean
  onChange: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  return (
    <section className="max-w-2xl rounded-xl bg-ink p-6 text-on-ink sm:p-8">
      <Label className="text-on-ink/60">{t("connect.keep.title", { app: app.appName })}</Label>
      <p className="mt-3 font-display text-[24px] leading-snug font-semibold tracking-[-0.02em] text-balance">
        {allowanceSentence(app.appName, termsOf(live))}
      </p>
      {live.left !== null && live.periodEndsAt ? (
        <p className="mt-3 text-body-sm text-on-ink/70">
          {t("card.left", { left: usd(live.left), date: shortDate(live.periodEndsAt) })}
        </p>
      ) : null}
      {wrongBrowser ? (
        <p className="mt-4 text-body-sm text-on-ink">{t("connect.wrongBrowser")}</p>
      ) : null}
      {problem ? (
        <ConditionLine id={problem.id} values={problem.values} className="mt-4 text-on-ink" />
      ) : null}
      <div className="mt-6 flex flex-wrap gap-3">
        <Button
          variant="onInk"
          size="lg"
          busy={busy}
          disabled={busy || wrongBrowser}
          onClick={async () => {
            setBusy(true)
            const r = await api.connectKeep(requestId).catch(() => null)
            if (r && "redirect" in r) {
              window.location.assign(r.redirect)
              return
            }
            setBusy(false)
            setProblem(r ?? { id: "connect-expired", values: {} })
          }}
        >
          {t("connect.keep")}
        </Button>
        <button
          type="button"
          onClick={onChange}
          className="h-12 rounded-full px-5 text-[16px] font-semibold text-on-ink underline-offset-4 hover:underline"
        >
          {t("connect.keep.change")}
        </button>
      </div>
    </section>
  )
}

function Chooser({
  view,
  app,
  live,
  wrongBrowser,
}: {
  view: ConnectView
  app: App
  live: AgentAllowanceView | null
  wrongBrowser: boolean
}) {
  const me = useMe().data
  const method = useMethodName()
  const router = useRouter()
  const href = useHref()
  const qc = useQueryClient()
  const ids = useId()
  const requestId = view.request?.id
  const grantId = view.grant?.id
  const balance = BigInt((me?.signedIn ? (me.balance ?? me.lastBalance) : null) ?? "0")
  const start = live
    ? { cap: typed(live.cap), most: live.most !== live.cap ? typed(live.most) : "" }
    : { cap: suggested(balance).cap, most: "" }

  const [bills, setBills] = useState<ConnectBill[]>(view.bills)
  const [chosen, setChosen] = useState<string[]>(() =>
    live
      ? live.bills.map((b) => b.savedBillId).filter((id) => view.bills.some((b) => b.id === id))
      : view.bills.slice(0, 1).map((b) => b.id),
  )
  const [adding, setAdding] = useState(view.bills.length === 0)
  const [cap, setCap] = useState(start.cap)
  const [most, setMost] = useState(start.most)
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>(live?.period ?? "30d")
  // changing an allowance keeps its end unless the person picks a new one
  const liveEnd = live && Date.parse(live.endsAt) > Date.now() ? live.endsAt : null
  const [days, setDays] = useState<(typeof ENDS)[number] | "keep">(liveEnd ? "keep" : 30)
  const [cardOn, setCardOn] = useState(!!live?.cardId)
  const [kinds, setKinds] = useState<number[]>(live?.cardId ? [...live.shopKinds] : [...KINDS])
  const [phase, setPhase] = useState<"idle" | "signing" | "allowing" | "allowed" | "leaving">(
    "idle",
  )
  const [problem, setProblem] = useState<Problem | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const capUnits = parseUsd(cap)
  const mostUnits = most.trim() ? parseUsd(most) : null
  const endsAt =
    days === "keep" && liveEnd
      ? new Date(liveEnd)
      : new Date(Date.now() + (days === "keep" ? 30 : days) * 86_400_000)
  const fieldError =
    chosen.length === 0
      ? t("connect.bills.pickOne")
      : mostUnits && capUnits && mostUnits > capUnits
        ? t("newCard.mostOverCap")
        : cardOn && kinds.length === 0
          ? t("newCard.noKinds")
          : null
  const ready =
    !!capUnits &&
    capUnits > 0n &&
    (most.trim() === "" || (!!mostUnits && mostUnits > 0n)) &&
    !fieldError
  const terms: Terms | null = ready
    ? {
        bills: bills.filter((b) => chosen.includes(b.id)).map((b) => b.label),
        cap: capUnits.toString(),
        most: mostUnits ? mostUnits.toString() : null,
        period,
        endsAt: endsAt.toISOString(),
        shopKinds: cardOn ? kinds : null,
      }
    : null
  const busy = phase !== "idle"

  async function allow() {
    if (!terms || !capUnits) return
    setProblem(null)
    setNote(null)
    setPhase("signing")
    const prepared = await api
      .allowancePrepare({
        bills: chosen,
        cap: capUnits.toString(),
        most: mostUnits ? mostUnits.toString() : null,
        period,
        endsAt: endsAt.toISOString(),
        card: cardOn ? { shopKinds: kinds } : null,
        ...(requestId ? { requestId } : { grantId }),
      })
      .catch(() => null)
    if (!prepared) {
      setPhase("idle")
      setNote(t("connect.failed"))
      return
    }
    if (prepared.kind === "ready") setPhase("signing")
    const out = await signAllowance(prepared, {
      requestId,
      onSigned: () => setPhase("allowing"),
    })
    if (out.kind === "cancelled") {
      setPhase("idle")
      setNote(t("connect.cancelled"))
      return
    }
    if (out.kind === "condition") {
      setPhase("idle")
      setProblem(out)
      return
    }
    if (out.kind === "failed") {
      setPhase("idle")
      setNote(t("connect.failed"))
      return
    }
    setPhase("allowed")
    await qc.invalidateQueries({ queryKey: keys.allowances })
    if (out.redirect) {
      window.location.assign(out.redirect)
      return
    }
    if (!requestId) router.push(href(`/autopay/${out.grantId}`))
  }

  async function readOnly() {
    if (!requestId) return
    setPhase("leaving")
    const r = await api.connectReadOnly(requestId).catch(() => null)
    if (r && "redirect" in r) {
      window.location.assign(r.redirect)
      return
    }
    setPhase("idle")
    setProblem(r ?? { id: "connect-expired", values: {} })
  }

  async function notNow() {
    if (!requestId) {
      router.push(href(grantId ? `/autopay/${grantId}` : "/autopay"))
      return
    }
    setPhase("leaving")
    const r = await api.connectDeny(requestId).catch(() => null)
    if (r?.redirect) {
      window.location.assign(r.redirect)
      return
    }
    setPhase("idle")
    setNote(t("connect.cancelled"))
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)] lg:items-start lg:gap-8">
      <div className="flex flex-col gap-6">
        {/* the bills it may pay */}
        <section className="rounded-xl border border-rule bg-card p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <Label>{t("connect.bills")}</Label>
            {!adding && bills.length > 0 ? (
              <Button variant="quiet" size="sm" onClick={() => setAdding(true)} disabled={busy}>
                <Plus className="size-4" aria-hidden />
                {t("connect.add")}
              </Button>
            ) : null}
          </div>
          {bills.length === 0 ? (
            <p className="mt-3 text-body-md text-pretty">
              {t("connect.bills.none", { app: app.appName })}
            </p>
          ) : (
            <ul className="mt-2 flex flex-col">
              {bills.map((b) => {
                const on = chosen.includes(b.id)
                return (
                  <li key={b.id} className="border-b border-rule last:border-b-0">
                    <label className="flex cursor-pointer items-center gap-3 py-3">
                      <BillerLogo serviceId={b.serviceId} kind={b.kind} size="size-10" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold">{b.label}</span>
                        <span className="block truncate text-body-sm text-mute">
                          <Last4 n={b.numberLast4} />
                          {b.verifiedName ? ` · ${b.verifiedName}` : ""}
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={busy}
                        onChange={(e) =>
                          setChosen((c) =>
                            e.target.checked ? [...c, b.id] : c.filter((x) => x !== b.id),
                          )
                        }
                        className="size-5 shrink-0 accent-[var(--color-ink)]"
                      />
                    </label>
                  </li>
                )
              })}
            </ul>
          )}
          {adding ? (
            <AddBill
              onCancel={bills.length > 0 ? () => setAdding(false) : null}
              onSaved={(b) => {
                setBills((all) => [b, ...all.filter((x) => x.id !== b.id)])
                setChosen((c) => (c.includes(b.id) ? c : [...c, b.id]))
                setAdding(false)
              }}
            />
          ) : null}
        </section>

        {/* the limit */}
        <section className="flex flex-col gap-5 rounded-xl border border-rule bg-card p-5 sm:p-6">
          {/* side by side from sm; on a phone the second label wraps and its field drops out of line, so they stack */}
          <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
            <Money
              label={t("connect.limit")}
              value={cap}
              onChange={setCap}
              hint={t("newCard.balance", { usd: usd(balance) })}
            />
            <Money
              label={t("connect.most")}
              value={most}
              onChange={setMost}
              hint={t("connect.most.hint")}
            />
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="label mb-1.5 text-mute">{t("newCard.every")}</legend>
            <div className="flex flex-wrap gap-2">
              {PERIODS.map((p) => (
                <Pick key={p} on={period === p} onClick={() => setPeriod(p)}>
                  {t(`card.period.${p}`)}
                </Pick>
              ))}
            </div>
          </fieldset>
          <fieldset className="flex flex-col gap-2">
            <legend className="label mb-1.5 text-mute">{t("newCard.until")}</legend>
            <div className="flex flex-wrap gap-2">
              {liveEnd ? (
                <Pick on={days === "keep"} onClick={() => setDays("keep")}>
                  {t("connect.keepEnd", { date: shortDate(liveEnd) })}
                </Pick>
              ) : null}
              {ENDS.map((d) => (
                <Pick key={d} on={days === d} onClick={() => setDays(d)}>
                  {t("newCard.days", { n: String(d) })}
                </Pick>
              ))}
            </div>
          </fieldset>
        </section>

        {/* a card of its own */}
        <section className="rounded-xl border border-rule bg-card p-5 sm:p-6">
          <Toggle
            id={`${ids}-card`}
            on={cardOn}
            onChange={setCardOn}
            label={t("connect.card")}
            line={t("connect.card.body", { app: app.appName })}
          />
          {cardOn ? (
            <fieldset className="mt-3 flex flex-col gap-1 border-t border-rule pt-3">
              <legend className="sr-only">{t("newCard.kinds")}</legend>
              {KINDS.map((k) => (
                <Toggle
                  key={k}
                  id={`${ids}-k${k}`}
                  on={kinds.includes(k)}
                  onChange={(on) =>
                    setKinds((ks) => (on ? [...ks, k].sort() : ks.filter((x) => x !== k)))
                  }
                  label={t(`card.kind.${k}`)}
                />
              ))}
            </fieldset>
          ) : null}
        </section>
      </div>

      {/* the read-back: what Face ID allows */}
      <aside className="flex flex-col gap-4 lg:sticky lg:top-6">
        <section className="rounded-xl bg-ink p-6 text-on-ink sm:p-7">
          <p className="font-display text-[22px] leading-snug font-semibold tracking-[-0.02em] text-balance sm:text-[24px]">
            {terms ? allowanceSentence(app.appName, terms) : "—"}
          </p>
          {terms ? (
            <p className="mt-4 text-body-sm text-on-ink/70 text-pretty">
              {t("connect.readback", { app: app.appName })}
            </p>
          ) : null}
          {fieldError ? (
            <p role="alert" className="mt-4 text-body-sm font-medium text-on-ink">
              {fieldError}
            </p>
          ) : null}
          {wrongBrowser ? (
            <p className="mt-4 text-body-sm text-on-ink">{t("connect.wrongBrowser")}</p>
          ) : null}
          {problem ? (
            <ConditionLine id={problem.id} values={problem.values} className="mt-4 text-on-ink" />
          ) : null}
          {note ? <p className="mt-4 text-body-sm text-on-ink/80">{note}</p> : null}
          <Button
            variant="onInk"
            size="lg"
            className="mt-6 w-full"
            onClick={allow}
            disabled={!ready || busy || wrongBrowser}
            busy={phase === "signing" || phase === "allowing"}
          >
            {phase === "allowing"
              ? t("connect.allowing")
              : phase === "allowed"
                ? requestId
                  ? t("connect.allowed", { app: app.appName })
                  : t("connect.allowed.change")
                : t("newCard.allow", { method })}
          </Button>
          {phase === "allowed" && requestId ? (
            <p className="mt-3 text-body-sm text-on-ink/70">
              {t("connect.allowed.here", { app: app.appName })}
            </p>
          ) : null}
        </section>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-1">
          {requestId ? (
            <Button
              variant="plain"
              size="sm"
              onClick={readOnly}
              disabled={busy || wrongBrowser}
              title={t("connect.readOnly.body", { app: app.appName })}
            >
              {t("connect.readOnly")}
            </Button>
          ) : null}
          <Button variant="plain" size="sm" onClick={notNow} disabled={busy}>
            {t("connect.notNow")}
          </Button>
        </div>
        <p className="px-1 text-body-sm text-mute text-pretty">
          {t("connect.stopNote", { app: app.appName })}
        </p>
        {cardOn ? <p className="px-1 text-body-sm text-mute">{t("card.testNote")}</p> : null}
      </aside>
    </div>
  )
}

const CENT = 10_000n
/** An amount as people type it: "5", or "2.50" when there are cents. */
function typed(units: string): string {
  const cents = BigInt(units) / CENT
  const r = cents % 100n
  return r === 0n ? `${cents / 100n}` : `${cents / 100n}.${r.toString().padStart(2, "0")}`
}
