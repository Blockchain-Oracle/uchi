"use client"
import { useQuery } from "@tanstack/react-query"
import type {
  AccountRefusalView,
  AutoTopupView,
  LinkView,
  Me,
  PurchaseView,
  SendView,
} from "@uchi/api"
import { BILL_KINDS, BILLERS, type BillerId } from "@uchi/config"
import { nairaAbout } from "@uchi/core"
import { t, tMaybe } from "@uchi/i18n"
import {
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  CalendarClock,
  ChevronRight,
  CreditCard,
  FlaskConical,
  Link2,
  Nfc,
  OctagonX,
  Plus,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react"
import Image from "next/image"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import { LogoDisc } from "@/components/coin"
import { BillLine, Last4 } from "@/components/ui/bill-line"
import { BillerLogo, billerName } from "@/components/ui/biller"
import { Button, ButtonLink, buttonClass } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { LiveDot, Panel, SectionHead, Skeleton } from "@/components/ui/panel"
import { refusalWords } from "@/lib/app/allowance"
import { useHref } from "@/lib/app/base"
import { api, type BillBadges, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { billAmount, clock, naira, usd } from "@/lib/app/format"
import { BILLER_LOGO, QDAY_LOGO } from "@/lib/biller-logos"
import { AddMoney } from "./add-money"
import { PurchaseRow } from "./card/purchase-row"
import { CardTeaser } from "./card-teaser"
import { left } from "./links/bill-card"
import { PaymentRow } from "./payment-row"
import { useMe } from "./providers"
import { Send } from "./send"
import { SendRow } from "./send-row"

const INTRO_KEY = "uchi.intro.seen"

/**
 * Home: what needs you, the balance in an ink card with the card beside it (Uchi is bills and a card), the six kinds
 * of bill, saved bills and recent payments (DESIGN.md § Screens, Home).
 */
export function Home() {
  const meQ = useMe()
  const me = meQ.data
  const member = me?.signedIn === true
  const payments = useQuery({ queryKey: keys.payments, queryFn: api.payments, enabled: member })
  const saved = useQuery({ queryKey: keys.savedBills, queryFn: api.savedBills, enabled: member })
  const cards = useQuery({ queryKey: keys.cards, queryFn: api.cards, enabled: member })
  const sends = useQuery({ queryKey: keys.sends, queryFn: api.sends, enabled: member })
  // links this account or this browser asked for (a visitor's too: the browser owns them until it signs in)
  const links = useQuery({ queryKey: keys.links, queryFn: api.links, enabled: me !== undefined })
  const asked = (links.data?.links ?? []).filter((l) => LINK_SHOWN.has(l.state)).slice(0, 4)
  const list = payments.data?.payments ?? []
  // bills and card purchases together, newest first
  const recent: Recent[] = [
    ...list.map((p) => ({ type: "payment" as const, at: p.createdAt, p })),
    ...(cards.data?.purchases ?? []).map((p) => ({
      type: "purchase" as const,
      at: p.createdAt,
      p,
    })),
    ...(sends.data?.sends ?? []).map((s) => ({ type: "send" as const, at: s.createdAt, s })),
  ].sort((a, b) => b.at.localeCompare(a.at))
  const needs = list.filter((p) => p.status === "taking_longer" || p.status === "unresolved")
  // an AI app refused on chain in the last day needs a look: change its allowance or pay it yourself
  const refusals = useQuery({ queryKey: keys.refusals, queryFn: api.refusals, enabled: member })
  const refused = (refusals.data?.refusals ?? [])
    .filter((r) => Date.now() - Date.parse(r.createdAt) < 86_400_000)
    .slice(0, 3)
  // an auto top-up that couldn't run (too few dollars, a changed name, the limit reached) needs you
  const autos = useQuery({ queryKey: keys.autos, queryFn: api.autos, enabled: member })
  const stuck = (autos.data?.autoTopups ?? []).filter((a) => a.needs && a.state === "needs")
  const [adding, setAdding] = useState(false)
  const [sending, setSending] = useState(false)

  return (
    <div className="flex flex-col gap-8" data-wide>
      <h1 className="sr-only">{t("app.nav.home")}</h1>
      {needs.length > 0 || refused.length > 0 || stuck.length > 0 ? (
        <section aria-labelledby="needs" className="rounded-xl border border-rule bg-card p-2">
          <p id="needs" className="flex items-center gap-2 px-4 pt-3 pb-1 text-sm font-semibold">
            <LiveDot />
            {t("home.needs.title")}
          </p>
          <ul>
            {needs.map((p) => (
              <NeedsRow
                key={p.id}
                id={p.id}
                serviceId={p.serviceId}
                last4={p.numberLast4}
                deliverBy={p.deliverBy}
              />
            ))}
            {stuck.map((a) => (
              <AutoNeedsRow key={a.id} a={a} onAdd={() => setAdding(true)} />
            ))}
            {refused.map((r) => (
              <RefusedRow key={r.id} r={r} />
            ))}
          </ul>
        </section>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        {member ? (
          <Balance
            me={me}
            failed={meQ.isError}
            onAdd={() => setAdding(true)}
            onSend={() => setSending(true)}
            retry={() => meQ.refetch()}
          />
        ) : (
          <TryCard />
        )}
        <CardTeaser cards={member ? (cards.data?.cards ?? []) : []} />
      </div>

      {!member ? <Intro /> : null}

      <Kinds />

      {!member ? <LinkOpener /> : null}

      {member && (saved.data?.bills.length ?? 0) > 0 ? (
        <Saved bills={saved.data?.bills ?? []} />
      ) : null}

      {asked.length > 0 ? <YourLinks links={asked} /> : null}

      {member ? (
        payments.isPending ? (
          <Panel aria-busy>
            <Skeleton className="h-6 w-28" />
            {[0, 1, 2].map((i) => (
              <div key={i} className="mt-4 flex items-center gap-4">
                <Skeleton className="size-11 rounded-full" />
                <div className="flex-1">
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="mt-2 h-3 w-1/3" />
                </div>
                <Skeleton className="h-7 w-24 rounded-full" />
              </div>
            ))}
          </Panel>
        ) : recent.length > 0 ? (
          <RecentList list={recent.slice(0, 5)} />
        ) : (
          <Checklist />
        )
      ) : null}

      <NetworkNote />
      <AddMoney open={adding} onClose={() => setAdding(false)} />
      <Send open={sending} onClose={() => setSending(false)} />
    </div>
  )
}

/** Where the held money waits: for bills, for the card, or both with each amount. */
function heldWhere(me: { heldBillsUsd: string; heldCardUsd: string }): string {
  const bills = me.heldBillsUsd !== "0"
  const card = me.heldCardUsd !== "0"
  if (bills && card)
    return t("home.balance.heldBoth", { bills: usd(me.heldBillsUsd), card: usd(me.heldCardUsd) })
  return card ? t("home.balance.heldCard") : t("home.balance.heldBills")
}

/** The balance: an ink card, money large, what's ready and what's held, then the actions as paper pills. */
function Balance({
  me,
  failed,
  onAdd,
  onSend,
  retry,
}: {
  me: Extract<Me, { signedIn: true }>
  failed: boolean
  onAdd: () => void
  onSend: () => void
  retry: () => void
}) {
  const href = useHref()
  const unread = me.balance === null || failed
  const rate = useQuery({ queryKey: keys.rate, queryFn: api.rate, staleTime: 30_000 })
  const rateParts = rate.data
    ? { scaled: BigInt(rate.data.scaled), decimals: rate.data.decimals }
    : null
  // what clients owe (S06b): the same list Invoices reads, so the two always agree
  const owed = useQuery({ queryKey: keys.invoices, queryFn: api.invoices, staleTime: 30_000 })
  const ghost =
    "border border-on-ink/25 bg-transparent px-2 text-on-ink hover:bg-white/10 max-sm:text-[14px]"
  return (
    <section
      aria-labelledby="balance"
      className="relative flex flex-col overflow-hidden rounded-xl bg-ink p-6 text-on-ink sm:p-7"
    >
      <span className="glow" />
      <div className="relative flex items-center justify-between gap-3">
        <p id="balance" className="label text-on-ink/60">
          {t("home.balance.label")}
        </p>
        <Image
          src={QDAY_LOGO}
          alt={t("brand.qday")}
          width={73}
          height={24}
          className="h-3.5 w-auto opacity-70 invert"
        />
      </div>
      <p className="amount relative mt-3 font-display text-money-xl">
        {usd(me.balance ?? me.lastBalance)}
      </p>
      {/* what the dollars are worth back home, at the live rate (dollars first, naira after) */}
      <p className="amount relative mt-1.5 min-h-5 text-sm text-on-ink/60">
        {rateParts
          ? t("home.balance.naira", {
              naira: naira(nairaAbout(BigInt(me.balance ?? me.lastBalance ?? "0"), rateParts)),
            })
          : null}
      </p>
      {unread ? (
        <div className="relative mt-2 flex flex-wrap items-center gap-2 text-sm text-on-ink/80">
          <span>
            {t("home.balance.error", {
              value: usd(me.lastBalance),
              time: me.balanceAt ? clock(me.balanceAt) : "—",
            })}
          </span>
          <button
            type="button"
            onClick={retry}
            className="font-semibold underline-offset-4 hover:underline"
          >
            {t("app.retry")}
          </button>
        </div>
      ) : null}
      {me.starter === "pending" ? (
        <p className="relative mt-3 flex items-center gap-2 text-sm text-on-ink/75">
          <LiveDot />
          {t("condition.starter-pending")}
        </p>
      ) : null}
      {me.starter === "empty" ? (
        <ConditionLine
          id="starter-empty"
          className="relative mt-3 text-on-ink"
          action={
            <button
              type="button"
              onClick={onAdd}
              className="font-semibold underline underline-offset-4"
            >
              {t("condition.starter-empty.fix")}
            </button>
          }
        />
      ) : null}

      <dl className="relative mt-auto grid grid-cols-2 gap-2 pt-6 min-[480px]:grid-cols-3">
        <div className="rounded-2xl bg-white/[0.07] p-3.5">
          <dt className="text-xs text-on-ink/60">{t("home.balance.ready")}</dt>
          <dd className="amount mt-1 text-lg font-semibold">{usd(me.balance ?? me.lastBalance)}</dd>
        </div>
        <div className="rounded-2xl bg-white/[0.07] p-3.5">
          <dt className="text-xs text-on-ink/60">{t("home.balance.held")}</dt>
          <dd className="amount mt-1 text-lg font-semibold">
            {me.heldUsd !== "0" ? usd(me.heldUsd) : t("home.balance.none")}
          </dd>
          {me.heldUsd !== "0" ? (
            <dd className="mt-0.5 text-xs text-on-ink/60">{heldWhere(me)}</dd>
          ) : null}
        </div>
        {/* invoices (S06b): what clients owe, a faint green, opening Invoices; its own row on narrow phones */}
        <div className="relative rounded-2xl bg-delivered/15 p-3.5 transition-colors has-[a:hover]:bg-delivered/25 max-[479px]:col-span-2">
          <dt className="text-xs text-on-ink/60">{t("home.balance.owed")}</dt>
          <dd className="amount mt-1 text-lg font-semibold">
            <Link
              href={href("/invoices")}
              className="flex items-center gap-1 after:absolute after:inset-0 after:rounded-2xl"
            >
              {owed.data && owed.data.owed.total !== "0"
                ? usd(owed.data.owed.total)
                : t("home.balance.none")}
              <ChevronRight className="size-4 text-on-ink/60" aria-hidden />
            </Link>
          </dd>
        </div>
      </dl>

      {/* one way out and one way in as paper pills, then Add money, Send and Card as ghost pills (S06b) */}
      <div className="relative flex flex-col gap-2 pt-7">
        <div className="grid grid-cols-2 gap-2">
          <ButtonLink href={href("/pay")} variant="onInk">
            <Zap className="size-4" aria-hidden />
            {t("home.action.pay")}
          </ButtonLink>
          <ButtonLink href={href("/invoices")} variant="onInk">
            <ReceiptText className="size-4" aria-hidden />
            {t("home.action.getPaid")}
          </ButtonLink>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Button variant="plain" onClick={onAdd} className={ghost}>
            <Plus className="size-4 max-[379px]:hidden" aria-hidden />
            {t("home.action.add")}
          </Button>
          <Button variant="plain" onClick={onSend} className={ghost}>
            <ArrowUpRight className="size-4 max-[379px]:hidden" aria-hidden />
            {t("home.action.send")}
          </Button>
          <ButtonLink href={href("/card")} variant="plain" className={ghost}>
            <CreditCard className="size-4 max-[379px]:hidden" aria-hidden />
            {t("home.action.card")}
          </ButtonLink>
        </div>
      </div>
    </section>
  )
}

/** Visitors: an ink card that tries a real test meter (D-S02-17), the first payment making the account. */
function TryCard() {
  const href = useHref()
  return (
    <section
      aria-labelledby="try"
      className="relative flex flex-col overflow-hidden rounded-xl bg-ink p-6 text-on-ink sm:p-7"
    >
      <span className="glow" />
      <div className="relative flex items-start justify-between gap-4">
        <div>
          {/* phones skip the eyebrow and the disc, so the card below reaches the first screen */}
          <p className="label hidden text-on-ink/60 sm:block">{t("home.try.label")}</p>
          <h2
            id="try"
            className="font-display text-[28px] leading-tight font-semibold tracking-[-0.04em] sm:mt-2 sm:text-[36px]"
          >
            {t("home.try.title")}
          </h2>
          <p className="mt-2 max-w-md text-[15px] text-on-ink/70">{t("home.try.body")}</p>
        </div>
        <span className="hidden size-12 shrink-0 place-items-center rounded-full bg-live text-white sm:grid">
          <Zap className="size-5" aria-hidden />
        </span>
      </div>
      <div className="relative mt-auto flex flex-wrap items-center gap-x-5 gap-y-3 pt-6">
        <TryTestMeter onInk />
        <Link
          href={href("/sign-in")}
          className="text-sm font-semibold text-on-ink/80 underline-offset-4 hover:text-on-ink hover:underline"
        >
          {t("home.signIn")}
        </Link>
      </div>
      <p className="relative mt-5 flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-on-ink/10 pt-4 text-body-sm text-on-ink/65">
        <span className="label text-on-ink/55">{t("home.balance.label")}</span>
        <span aria-hidden className="amount font-display text-[20px] font-semibold text-on-ink">
          —
        </span>
        <span className="sr-only">{t("home.balance.none")}</span>
        <span>{t("home.balance.visitor")}</span>
      </p>
    </section>
  )
}

/** "Someone sent you a link? Open it": paste any Uchi link (a receipt today; pay links when they ship). */
function LinkOpener() {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState("")
  const [bad, setBad] = useState(false)
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-rule bg-card p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
      <p className="flex items-center gap-3 font-semibold">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-wash">
          <Link2 className="size-[18px]" aria-hidden />
        </span>
        {t("home.link.ask")}
      </p>
      {open ? (
        <form
          className="flex flex-col gap-2 sm:min-w-[340px]"
          onSubmit={(e) => {
            e.preventDefault()
            const path = uchiPath(value)
            if (path) window.location.assign(path)
            else setBad(true)
          }}
        >
          <span className="flex gap-2">
            <label className="sr-only" htmlFor="uchi-link">
              {t("home.link.placeholder")}
            </label>
            <input
              id="uchi-link"
              // biome-ignore lint/a11y/noAutofocus: the person just asked for this field
              autoFocus
              value={value}
              onChange={(e) => {
                setValue(e.target.value)
                setBad(false)
              }}
              placeholder={t("home.link.placeholder")}
              className="h-11 min-w-0 flex-1 rounded-md border border-input bg-card px-4 text-[15px] outline-none placeholder:text-mute focus:border-ink focus:ring-3 focus:ring-ink/15"
            />
            <Button type="submit" size="md">
              {t("home.link.go")}
            </Button>
          </span>
          {bad ? <ConditionLine id="not-a-link" field /> : null}
        </form>
      ) : (
        <Button variant="secondary" size="md" onClick={() => setOpen(true)}>
          {t("home.link.open")}
        </Button>
      )}
    </section>
  )
}

/** The path of a Uchi link people can open here: a public receipt (`/r/<slug>`), on any Uchi address. */
function uchiPath(raw: string): string | null {
  const text = raw.trim()
  if (!text) return null
  let url: URL
  try {
    url = new URL(
      text.startsWith("/") ? text : text.includes("://") ? text : `https://${text}`,
      window.location.origin,
    )
  } catch {
    return null
  }
  const ours =
    url.origin === window.location.origin ||
    url.hostname === "uchipay.xyz" ||
    url.hostname.endsWith(".uchipay.xyz")
  if (!ours) return null
  return /^\/r\/[A-Za-z0-9_-]+$/.test(url.pathname) ? url.pathname : null
}

/** "Try a test meter": a DisCo's test meter held for this visitor, then Pay opens with it filled (D-S02-17). */
export function TryTestMeter({
  size = "lg",
  onInk = false,
}: {
  size?: "lg" | "md"
  onInk?: boolean
}) {
  const href = useHref()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [none, setNone] = useState(false)
  return (
    <div className="flex flex-col gap-2">
      <Button
        size={size}
        variant={onInk ? "onInk" : "primary"}
        busy={busy}
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          setNone(false)
          try {
            const m = await api.testMeter()
            const q = new URLSearchParams({
              biller: m.serviceId,
              number: m.number,
              variant: m.meterType,
              naira: String(Number(BigInt(m.kobo) / 100n)),
            })
            router.push(`${href("/pay/electricity")}?${q}`)
          } catch {
            setNone(true)
            setBusy(false)
          }
        }}
      >
        {t("home.try.button")}
        <ArrowRight className="size-4.5" aria-hidden />
      </Button>
      {none ? (
        <p className={cn("text-body-sm", onInk ? "text-on-ink/80" : "text-mute")}>
          {t("home.try.busy")}
        </p>
      ) : null}
    </div>
  )
}

/** For a visitor: how Uchi pays, in three steps, once. */
function Intro() {
  const [show, setShow] = useState(false)
  useEffect(() => setShow(localStorage.getItem(INTRO_KEY) !== "1"), [])
  if (!show) return null
  const cards = [
    { Icon: BadgeCheck, title: "home.intro.1.title", body: "home.intro.1.body" },
    { Icon: ShieldCheck, title: "home.intro.2.title", body: "home.intro.2.body" },
    { Icon: RotateCcw, title: "home.intro.3.title", body: "home.intro.3.body" },
  ] as const
  return (
    <section aria-label={t("home.intro.label")} className="flex flex-col gap-3">
      <SectionHead
        title={t("home.intro.label")}
        action={
          <button
            type="button"
            onClick={() => {
              localStorage.setItem(INTRO_KEY, "1")
              setShow(false)
            }}
            className="text-sm font-semibold text-mute hover:text-ink"
          >
            {t("home.intro.skip")}
          </button>
        }
      />
      <ol className="grid gap-3 md:grid-cols-3">
        {cards.map((c) => (
          <li key={c.title} className="rounded-xl border border-rule bg-card p-5">
            <span className="grid size-10 place-items-center rounded-full bg-ink text-on-ink">
              <c.Icon className="size-[18px]" aria-hidden />
            </span>
            <h3 className="mt-4 font-display text-[18px] font-semibold tracking-[-0.02em]">
              {t(c.title)}
            </h3>
            <p className="mt-1 text-body-sm text-mute">{t(c.body)}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}

/**
 * The six kinds as white tiles with their billers' real logos; electricity and airtime abroad take a full row each
 * (DESIGN.md § Kind tile).
 */
export function Kinds({ title = true }: { title?: boolean }) {
  const href = useHref()
  return (
    <section aria-labelledby="kinds" className="flex flex-col gap-3">
      {title ? (
        <SectionHead id="kinds" title={t("home.kinds.title")} line={t("home.kinds.line")} />
      ) : null}
      <ul className="grid grid-cols-2 gap-3 sm:gap-4">
        {BILL_KINDS.map((kind) => {
          const billers = BILLERS[kind] as readonly BillerId[]
          // data plans repeat their network's logo: one disc per brand
          const logos = [...new Set(billers.map((b) => BILLER_LOGO[b]))]
          // electricity and airtime abroad take a full row each: six kinds close in even rows
          const wide = kind === "electricity" || kind === "airtime-abroad"
          return (
            <li key={kind} className={cn("min-w-0", wide && "col-span-2")}>
              <Link
                href={href(`/pay/${kind}`)}
                className="group relative flex h-full min-h-[150px] flex-col justify-between gap-5 overflow-hidden rounded-xl border border-rule bg-card p-4 transition-[translate,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-ink/20 hover:shadow-lift sm:min-h-[180px] sm:p-5"
              >
                <span className="flex items-start justify-between gap-3">
                  <KindLogos logos={logos} wide={wide} />
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-wash transition-colors group-hover:bg-ink group-hover:text-on-ink">
                    <ArrowUpRight className="size-4" aria-hidden />
                  </span>
                </span>
                <span>
                  <span className="block font-display text-[20px] font-semibold tracking-[-0.03em] sm:text-[24px]">
                    {t(`kind.${kind}`)}
                  </span>
                  <span className="mt-0.5 block text-sm font-medium text-ink/70">
                    {t(`home.kinds.count.${kind}`, { count: billers.length })}
                  </span>
                  <span className="mt-1 hidden text-sm text-mute sm:block">
                    {t(`home.kinds.note.${kind}`)}
                  </span>
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Overlapping discs with a white ring for a few billers; a wrapping row and "+n" for electricity's twelve. */
function KindLogos({ logos, wide }: { logos: string[]; wide: boolean }) {
  if (wide) {
    // phones draw five, wider screens eight: each "+n" counts from what its width shows
    const phone = 5
    const shown = 8
    const more =
      "grid h-9 place-items-center rounded-full bg-wash px-2.5 font-mono text-xs font-semibold text-mute sm:h-10"
    return (
      <span className="flex flex-wrap items-center gap-1.5">
        {logos.slice(0, shown).map((src, i) => (
          <LogoDisc
            key={src}
            src={src}
            className={cn("size-9 ring-1 ring-rule sm:size-10", i >= phone && "max-sm:hidden")}
          />
        ))}
        {logos.length > phone ? (
          <span className={cn(more, "sm:hidden")}>+{logos.length - phone}</span>
        ) : null}
        {logos.length > shown ? (
          <span className={cn(more, "max-sm:hidden")}>+{logos.length - shown}</span>
        ) : null}
      </span>
    )
  }
  return (
    <span className="flex items-center -space-x-3 sm:-space-x-2">
      {logos.slice(0, 4).map((src, i) => (
        <LogoDisc
          key={src}
          src={src}
          // a half tile holds the discs and its arrow: three on a phone, two under 360 px (the count says how many)
          className={cn(
            "size-8 ring-2 ring-card sm:size-11",
            i === 3 && "max-sm:hidden",
            i === 2 && "max-xs:hidden",
          )}
        />
      ))}
    </span>
  )
}

function NeedsRow({
  id,
  serviceId,
  last4,
  deliverBy,
}: {
  id: string
  serviceId: string
  last4: string
  deliverBy: string | null
}) {
  const href = useHref()
  return (
    <li>
      <Link
        href={href(`/payments/${id}`)}
        className="flex items-center gap-3 rounded-2xl px-4 py-3 transition-colors hover:bg-paper"
      >
        <BillerLogo serviceId={serviceId} size="size-9" />
        <p className="min-w-0 flex-1 text-body-sm">
          {t("home.needs.longer", {
            biller: billerName(serviceId),
            last4,
            time: deliverBy ? clock(deliverBy) : "—",
          })}
        </p>
        <span className={buttonClass("quiet", "sm")}>{t("home.needs.open")}</span>
      </Link>
    </li>
  )
}

/** An auto top-up that needs you: what it is and why, with its fix (Add money for too few dollars). */
function AutoNeedsRow({ a, onAdd }: { a: AutoTopupView; onAdd: () => void }) {
  const href = useHref()
  const needs = a.needs
  if (!needs) return null
  const why =
    tMaybe(`auto.needs.${needs.id}`, needs.values) ??
    tMaybe(`condition.${needs.id}`, needs.values) ??
    ""
  return (
    <li className="flex items-center gap-3 rounded-2xl px-4 py-3">
      <BillerLogo serviceId={a.bill.serviceId} size="size-9" />
      <Link href={href(`/autopay/${a.id}`)} className="min-w-0 flex-1 text-body-sm hover:underline">
        <span className="block font-semibold">{t("home.needs.auto", { label: a.bill.label })}</span>
        <span className="line-clamp-2 text-mute text-pretty">{why}</span>
      </Link>
      {needs.id === "balance-low" ? (
        <button type="button" onClick={onAdd} className={buttonClass("quiet", "sm")}>
          {t("condition.balance-low.fix")}
        </button>
      ) : (
        <Link href={href(`/autopay/${a.id}`)} className={buttonClass("quiet", "sm")}>
          {t("home.needs.open")}
        </Link>
      )}
    </li>
  )
}

function RefusedRow({ r }: { r: AccountRefusalView }) {
  const href = useHref()
  return (
    <li>
      <Link
        href={href(`/autopay/${r.grantId}`)}
        className="flex items-center gap-3 rounded-2xl px-4 py-3 transition-colors hover:bg-paper"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-danger-surface text-danger">
          <OctagonX className="size-4" aria-hidden />
        </span>
        {/* who and when, then why: two refusals with the same reason are told apart by their time */}
        <span className="min-w-0 flex-1 text-body-sm">
          <span className="block font-semibold">
            {t("home.needs.refused", { app: r.appName, time: clock(r.createdAt) })}
          </span>
          <span className="line-clamp-2 text-mute text-pretty">{refusalWords(r, r.appName)}</span>
        </span>
        <span className={buttonClass("quiet", "sm")}>{t("home.needs.open")}</span>
      </Link>
    </li>
  )
}

export function Saved({
  bills,
  grid = false,
}: {
  bills: {
    id: string
    label: string
    kind: string
    serviceId: string
    number: string
    variant: string | null
    verifiedName: string | null
    badges?: BillBadges | undefined
  }[]
  /** The Saved bills page lays them out in a grid; Home scrolls them in a row. */
  grid?: boolean
}) {
  const href = useHref()
  return (
    <section aria-labelledby={grid ? undefined : "saved"} className="flex flex-col gap-3">
      {/* on the Saved bills page each kind's group has its own title */}
      {grid ? null : (
        <SectionHead
          id="saved"
          title={t("home.saved.title")}
          action={
            <Link href={href("/bills")} className="text-sm font-semibold text-mute hover:text-ink">
              {t("home.recent.all")}
            </Link>
          }
        />
      )}
      <ul
        className={
          grid
            ? "grid gap-3 sm:grid-cols-2"
            : "-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0"
        }
      >
        {bills.map((b) => {
          const q = new URLSearchParams({
            biller: b.serviceId,
            number: b.number,
            ...(b.variant ? { variant: b.variant } : {}),
          })
          return (
            <li
              key={b.id}
              className={cn(
                "flex flex-col rounded-xl border border-rule bg-card p-4",
                grid ? "" : "w-[248px] shrink-0 snap-start",
              )}
            >
              <Link
                href={href(`/bills/${b.id}`)}
                aria-label={t("bill.open", { label: b.label })}
                className="-m-2 flex items-center gap-3 rounded-lg p-2 hover:bg-paper"
              >
                <BillerLogo serviceId={b.serviceId} kind={b.kind} tile size="size-11" />
                <div className="min-w-0">
                  <p className="truncate font-semibold">{b.label}</p>
                  <BillLine
                    parts={[b.verifiedName ?? billerName(b.serviceId)]}
                    last4={b.number.slice(-4)}
                    className="text-body-sm text-mute"
                  />
                </div>
              </Link>
              {grid && b.badges ? <Badges badges={b.badges} /> : null}
              <ButtonLink
                href={`${href(`/pay/${b.kind}`)}?${q}`}
                variant="secondary"
                className="mt-4 w-full"
                aria-label={t("home.saved.payLabel", { label: b.label })}
              >
                {t("home.saved.pay")}
              </ButtonLink>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** What a saved bill is part of (acceptance/S06.md D-S06-9): its auto top-up, AI apps that may pay it, a sticker. */
function Badges({ badges }: { badges: BillBadges }) {
  // a word and an icon each, as every status
  const on = [
    badges.autoTopupId ? { w: t("bills.badge.auto"), Icon: CalendarClock } : null,
    badges.aiApps.length === 1
      ? { w: t("bills.badge.ai", { app: badges.aiApps[0]?.appName ?? "" }), Icon: Sparkles }
      : badges.aiApps.length > 1
        ? { w: t("bills.badge.ais", { n: String(badges.aiApps.length) }), Icon: Sparkles }
        : null,
    badges.sticker ? { w: t("bills.badge.sticker"), Icon: Nfc } : null,
  ].filter((x) => x !== null)
  if (!on.length) return null
  return (
    <p className="mt-3 flex flex-wrap gap-1.5">
      {on.map(({ w, Icon }) => (
        <span
          key={w}
          className="inline-flex max-w-full items-center gap-1 rounded-full bg-wash px-2.5 py-1 text-[12px] font-semibold text-ink"
        >
          <Icon className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{w}</span>
        </span>
      ))}
    </p>
  )
}

/** On Home: links still waiting, being paid, or paid or sent back lately. */
const LINK_SHOWN = new Set<LinkView["state"]>(["open", "being_paid", "paid", "refunded"])

/** The links you asked for (flows/pay-link.md): each opens its page, where it is shared, edited or cancelled. */
function YourLinks({ links }: { links: LinkView[] }) {
  const href = useHref()
  return (
    <section aria-labelledby="your-links" className="flex flex-col gap-3">
      <SectionHead id="your-links" title={t("link.yours")} />
      <ul className="divide-y divide-rule overflow-hidden rounded-xl border border-rule bg-card">
        {links.map((l) => (
          <li key={l.id}>
            <Link
              href={href(`/p/${l.id}`)}
              className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-paper sm:px-5"
            >
              <BillerLogo serviceId={l.bill.serviceId} kind={l.bill.kind} size="size-11" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{billerName(l.bill.serviceId)}</span>
                <span className="block text-body-sm text-mute">
                  <Last4 n={l.bill.numberLast4} /> ·{" "}
                  {l.state === "open"
                    ? t("link.owner.open", { left: left(Date.parse(l.expiresAt), Date.now()) })
                    : t(`link.owner.${l.state}`)}
                </span>
              </span>
              <span className="amount shrink-0 font-display text-[17px] font-semibold tracking-[-0.02em]">
                {billAmount(l.bill.kobo, l.bill.serviceId)}
              </span>
              <ChevronRight className="size-4 shrink-0 text-mute max-sm:hidden" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

type Recent =
  | { type: "payment"; at: string; p: Parameters<typeof PaymentRow>[0]["p"] }
  | { type: "purchase"; at: string; p: PurchaseView }
  | { type: "send"; at: string; s: SendView }

function RecentList({ list }: { list: Recent[] }) {
  const href = useHref()
  return (
    <section aria-labelledby="recent" className="flex flex-col gap-3">
      <SectionHead
        id="recent"
        title={t("home.recent.title")}
        action={
          <Link href={href("/activity")} className="text-sm font-semibold text-mute hover:text-ink">
            {t("home.recent.all")}
          </Link>
        }
      />
      <ul className="divide-y divide-rule overflow-hidden rounded-xl border border-rule bg-card">
        {list.map((r) =>
          r.type === "payment" ? (
            <PaymentRow key={r.p.id} p={r.p} />
          ) : r.type === "purchase" ? (
            <PurchaseRow key={r.p.id} p={r.p} />
          ) : (
            <SendRow key={r.s.hash} s={r.s} />
          ),
        )}
      </ul>
    </section>
  )
}

/** Phones only: the sidebar's Get started, for a member with no payment yet. */
function Checklist() {
  const href = useHref()
  return (
    <section
      aria-labelledby="checklist"
      className="rounded-xl border border-rule bg-card p-5 lg:hidden"
    >
      <div className="flex items-center justify-between">
        <h2 id="checklist" className="font-display text-section-title">
          {t("home.checklist.title")}
        </h2>
        <span className="font-mono text-[11px] text-mute">0/2</span>
      </div>
      <div className="mt-3 h-1 overflow-hidden rounded-full bg-wash" />
      <ol className="mt-4 flex flex-col gap-1">
        <li>
          <Link
            href={href("/pay")}
            className="flex items-center gap-3 rounded-2xl bg-paper px-3 py-3 font-semibold"
          >
            <span className="size-4 rounded-full ring-1 ring-ink/30" />
            {t("home.checklist.pay")}
            <ArrowRight className="ml-auto size-4" aria-hidden />
          </Link>
        </li>
        <li className="flex items-center gap-3 px-3 py-3 text-mute">
          <span className="size-4 rounded-full ring-1 ring-ink/20" />
          {t("home.checklist.save")}
        </li>
      </ol>
    </section>
  )
}

/** Test mode, said once at the foot: a butter note (DESIGN.md § Components, Mode chip). */
function NetworkNote() {
  return (
    <p className="flex items-start gap-2.5 rounded-[22px] bg-butter/60 p-4 text-sm text-ink">
      <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        <span className="font-semibold">{t("home.network.title")}.</span> {t("home.network.body")}
      </span>
    </p>
  )
}
