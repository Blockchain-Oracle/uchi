"use client"
import { useQueryClient } from "@tanstack/react-query"
import type { CardView } from "@uchi/api"
import { CARD_TRY_PURCHASES } from "@uchi/config"
import { parseUsd } from "@uchi/core"
import { t } from "@uchi/i18n"
import { useRouter } from "next/navigation"
import { useId, useState } from "react"
import { useMe } from "@/components/app/providers"
import { Button } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { Sheet } from "@/components/ui/sheet"
import { useHref } from "@/lib/app/base"
import { sentence, signCardOperation } from "@/lib/app/card"
import { api, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { usd } from "@/lib/app/format"
import { useMethodName } from "@/lib/app/passkey"

const PERIODS = ["day", "week", "30d"] as const
const ENDS = [7, 30, 90] as const
const KINDS = [0, 1, 2, 3, 4] as const
const CENT = 10_000n

/** An amount as people type it: "5", or "2.50" when there are cents. */
function typed(units: string): string {
  const cents = BigInt(units) / CENT
  const r = cents % 100n
  return r === 0n ? `${cents / 100n}` : `${cents / 100n}.${r.toString().padStart(2, "0")}`
}

/** The largest test purchase on the Try panel, in cents. */
const TRY_MOST_CENTS = BigInt(Math.max(...Object.values(CARD_TRY_PURCHASES).map((p) => p.cents)))

/**
 * A limit suggested from the balance: up to $5 in whole dollars where there are any; under a dollar (a starter
 * grant), the balance in 5¢ steps, at most a purchase what the test purchases need.
 */
export function suggested(balance: bigint): { cap: string; most: string } {
  const dollars = balance / (100n * CENT)
  if (dollars >= 1n) {
    const cap = dollars >= 5n ? 5n : dollars
    // half the limit a purchase (D-S03-10: "$1 every 30 days, at most $0.50 a purchase")
    return { cap: `${cap}`, most: cap >= 2n ? `${cap / 2n}` : "0.50" }
  }
  const cents = balance / CENT
  const capCents = cents >= 10n ? cents - (cents % 5n) : 10n
  const mostCents = capCents > TRY_MOST_CENTS ? TRY_MOST_CENTS : capCents
  return { cap: typed((capCents * CENT).toString()), most: typed((mostCents * CENT).toString()) }
}

/**
 * Get a card: one sheet, the sentence built as the person chooses (flows/card.md § Get a card), then one Face ID that
 * puts the limit on Aevum. The card issuer makes the card once it's mined; the sheet waits and opens the card.
 * With `change`, the same sheet changes that card's limit (§ Freeze, stop, change): its name, kind of card and end
 * date stay; one Face ID stops the old limit and puts the new one on Aevum.
 */
export function NewCard({
  open,
  onClose,
  change,
}: {
  open: boolean
  onClose: () => void
  change?: CardView
}) {
  const me = useMe().data
  const method = useMethodName()
  const router = useRouter()
  const href = useHref()
  const qc = useQueryClient()
  const balance = BigInt((me?.signedIn ? (me.balance ?? me.lastBalance) : null) ?? "0")
  const start = change ? { cap: typed(change.cap), most: typed(change.most) } : suggested(balance)
  const [name, setName] = useState(change?.name ?? t("newCard.namePlaceholder"))
  const [cap, setCap] = useState(start.cap)
  const [most, setMost] = useState(start.most)
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>(change?.period ?? "30d")
  const [days, setDays] = useState<(typeof ENDS)[number]>(30)
  const [kinds, setKinds] = useState<number[]>(change ? [...change.shopKinds] : [...KINDS])
  const [one, setOne] = useState(change?.onePurchase ?? false)
  const [busy, setBusy] = useState<null | "signing" | "making">(null)
  const [problem, setProblem] = useState<{ id: string; values: Record<string, string> } | null>(
    null,
  )
  const [note, setNote] = useState<string | null>(null)
  const ids = useId()

  const capUnits = parseUsd(cap)
  const mostUnits = parseUsd(most)
  const endsAt = change ? new Date(change.endsAt) : new Date(Date.now() + days * 86_400_000)
  const fieldError =
    !mostUnits || mostUnits <= 0n
      ? null
      : !one && capUnits && mostUnits > capUnits
        ? t("newCard.mostOverCap")
        : kinds.length === 0
          ? t("newCard.noKinds")
          : null
  const ready =
    !!mostUnits &&
    mostUnits > 0n &&
    (one || (!!capUnits && capUnits > 0n)) &&
    !fieldError &&
    name.trim().length > 0

  const words = ready
    ? sentence({
        cap: (one ? mostUnits : capUnits)?.toString() ?? "0",
        most: mostUnits?.toString() ?? "0",
        period,
        endsAt: endsAt.toISOString(),
        onePurchase: one,
      })
    : null

  async function allow() {
    if (!ready || !mostUnits) return
    setProblem(null)
    setNote(null)
    setBusy("signing")
    const capText = (one ? mostUnits : (capUnits ?? mostUnits)).toString()
    const prepared = await (change
      ? api.cardLimit({
          cardId: change.id,
          cap: capText,
          most: mostUnits.toString(),
          period,
          shopKinds: kinds,
        })
      : api.cardPrepare({
          name: name.trim(),
          cap: capText,
          most: mostUnits.toString(),
          period,
          endsAt: endsAt.toISOString(),
          shopKinds: kinds,
          onePurchase: one,
        })
    ).catch(() => null)
    if (!prepared) {
      setBusy(null)
      setProblem({ id: "issuer-down", values: {} })
      return
    }
    const out = await signCardOperation(prepared)
    if (out.kind === "cancelled") {
      setBusy(null)
      setNote(change ? t("card.limit.cancelled") : t("newCard.cancelled"))
      return
    }
    if (out.kind === "condition") {
      setBusy(null)
      setProblem({ id: out.id, values: out.values })
      return
    }
    if (out.kind === "failed") {
      setBusy(null)
      setProblem({ id: "issuer-down", values: {} })
      return
    }
    if (change) {
      // mined: the card's page shows the new limit once it is the card's own
      setBusy("making")
      for (let i = 0; i < 30; i++) {
        const r = await api.card(change.id).catch(() => null)
        if (r && r.card.approveTx !== change.approveTx) break
        await new Promise((ok) => setTimeout(ok, 1000))
      }
      await qc.invalidateQueries({ queryKey: keys.card(change.id) })
      await qc.invalidateQueries({ queryKey: keys.cards })
      setBusy(null)
      onClose()
      return
    }
    // mined: the issuer opens the card; wait for it here, then show it
    setBusy("making")
    const cardId = out.cardId
    for (let i = 0; i < 40; i++) {
      const r = await api.card(cardId).catch(() => null)
      if (r && (r.card.state === "ready" || r.card.state === "failed")) break
      await new Promise((ok) => setTimeout(ok, 1500))
    }
    await qc.invalidateQueries({ queryKey: keys.cards })
    setBusy(null)
    onClose()
    router.push(href(`/card/${cardId}`))
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={change ? t("card.limit.change") : t("newCard.title")}
      locked={busy !== null}
    >
      <div className="flex flex-col gap-5 px-5 pt-4 pb-6 lg:px-6">
        {change ? null : (
          <label className="flex flex-col gap-1.5">
            <span className="label text-mute">{t("newCard.name")}</span>
            <input
              value={name}
              maxLength={24}
              onChange={(e) => setName(e.target.value)}
              className="h-12 w-full rounded-md border border-input bg-card px-4 text-[16px] outline-none focus:border-ink focus:ring-3 focus:ring-ink/15"
            />
          </label>
        )}

        {change ? null : (
          <Toggle
            id={`${ids}-one`}
            on={one}
            onChange={setOne}
            label={t("newCard.one")}
            line={t("newCard.one.body")}
          />
        )}

        <div className={cn("grid gap-3", one ? "grid-cols-1" : "grid-cols-2")}>
          {one ? null : (
            <Money
              label={t("newCard.limit")}
              value={cap}
              onChange={setCap}
              hint={t("newCard.balance", { usd: usd(balance) })}
            />
          )}
          <Money label={t("newCard.most")} value={most} onChange={setMost} />
        </div>

        {one ? null : (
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
        )}

        {change ? null : (
          <fieldset className="flex flex-col gap-2">
            <legend className="label mb-1.5 text-mute">{t("newCard.until")}</legend>
            <div className="flex flex-wrap gap-2">
              {ENDS.map((d) => (
                <Pick key={d} on={days === d} onClick={() => setDays(d)}>
                  {t("newCard.days", { n: String(d) })}
                </Pick>
              ))}
            </div>
          </fieldset>
        )}

        <fieldset className="flex flex-col gap-1">
          <legend className="label mb-1.5 text-mute">{t("newCard.kinds")}</legend>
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
          <p className="mt-1 text-body-sm text-mute">{t("card.limit.never")}</p>
        </fieldset>

        {fieldError ? (
          <p role="alert" className="-mt-2 text-body-sm font-medium text-danger">
            {fieldError}
          </p>
        ) : null}

        <div className="rounded-xl bg-paper p-5">
          <p className="font-display text-[20px] leading-snug font-semibold tracking-[-0.02em] text-balance">
            {words ?? "—"}
          </p>
          <p className="mt-3 text-body-sm text-mute">
            {change ? t("card.limit.changeLine", { method }) : t("newCard.readback")}
          </p>
        </div>

        {problem ? <ConditionLine id={problem.id} values={problem.values} /> : null}
        {note ? <p className="text-body-sm text-mute">{note}</p> : null}

        <Button
          size="lg"
          onClick={allow}
          disabled={!ready || busy !== null}
          busy={busy !== null}
          aria-busy={busy !== null}
        >
          {busy === "making"
            ? change
              ? t("card.limit.changing")
              : t("card.making")
            : change
              ? t("card.limit.confirm", { method })
              : t("newCard.allow", { method })}
        </Button>
        <p className="text-center text-body-sm text-mute">{t("card.testNote")}</p>
      </div>
    </Sheet>
  )
}

export function Money({
  label,
  value,
  onChange,
  hint,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  hint?: string
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="label text-mute">{label}</span>
      <span className="relative">
        <span className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 font-display text-[18px] font-semibold">
          $
        </span>
        <input
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ""))}
          className="amount h-12 w-full rounded-md border border-input bg-card pr-4 pl-8 font-display text-[18px] font-semibold outline-none focus:border-ink focus:ring-3 focus:ring-ink/15"
        />
      </span>
      {hint ? <span className="text-body-sm text-mute">{hint}</span> : null}
    </label>
  )
}

export function Pick({
  on,
  onClick,
  children,
}: {
  on: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "inline-flex h-10 items-center rounded-full px-4 text-[14px] font-semibold transition-colors",
        on ? "bg-ink text-on-ink" : "bg-wash text-ink hover:bg-rule/60",
      )}
    >
      {children}
    </button>
  )
}

export function Toggle({
  id,
  on,
  onChange,
  label,
  line,
}: {
  id: string
  on: boolean
  onChange: (on: boolean) => void
  label: string
  line?: string
}) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-center justify-between gap-4 py-2">
      <span className="min-w-0">
        <span className="block text-[15px] font-semibold">{label}</span>
        {line ? <span className="block text-body-sm text-mute">{line}</span> : null}
      </span>
      <span className="relative inline-flex h-7 w-12 shrink-0 items-center">
        <input
          id={id}
          type="checkbox"
          role="switch"
          aria-checked={on}
          checked={on}
          onChange={(e) => onChange(e.target.checked)}
          className="peer sr-only"
        />
        <span className="absolute inset-0 rounded-full bg-rule transition-colors peer-checked:bg-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink" />
        <span className="absolute left-1 size-5 rounded-full bg-card shadow-sm transition-transform peer-checked:translate-x-5" />
      </span>
    </label>
  )
}
