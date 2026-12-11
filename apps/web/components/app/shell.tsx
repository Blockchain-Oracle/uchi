"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { AEVUM_EXPLORER_URL, DOCS_ORIGIN, SITE_ORIGIN } from "@uchi/config"
import { t } from "@uchi/i18n"
import {
  ArrowUpRight,
  Bookmark,
  BookOpen,
  Check,
  ChevronsUpDown,
  CreditCard,
  FileText,
  History,
  House,
  LogIn,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Repeat,
  Settings,
  WifiOff,
  X,
  Zap,
} from "lucide-react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { LangChoices, LangSelect } from "@/components/lang-switch"
import { Wordmark } from "@/components/uchi-mark"
import { CopyButton } from "@/components/ui/copy"
import { TestNetworkChip } from "@/components/ui/qday"
import { useBase, useHref } from "@/lib/app/base"
import { faceState, leftLine, ownCard } from "@/lib/app/card"
import { api, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { shortAddress, usd } from "@/lib/app/format"
import { Bell } from "./bell"
import { CardFace } from "./card-teaser"
import { Identicon } from "./identicon"
import { PausedBanner, type Pauses } from "./paused-banner"
import { useMe } from "./providers"

/**
 * The app frame (DESIGN.md § Components): from 1024 px an ink frame holding the ink sidebar (the account on top, the
 * places, Get started or the card, Settings, the wordmark) and the page on a paper panel; under it a top bar and the
 * ink dock. The sidebar collapses to icons with `[` and remembers it.
 */

type Item = { path: string; label: string; Icon: typeof House; soon?: boolean }

const ITEMS: Item[] = [
  { path: "/", label: "app.nav.home", Icon: House },
  { path: "/pay", label: "app.nav.pay", Icon: Zap },
  { path: "/bills", label: "app.nav.bills", Icon: Bookmark },
  { path: "/card", label: "app.nav.card", Icon: CreditCard },
  { path: "/invoices", label: "app.nav.invoices", Icon: FileText },
  { path: "/activity", label: "app.nav.activity", Icon: History },
  { path: "/autopay", label: "app.nav.autopay", Icon: Repeat },
]
const SETTINGS: Item = { path: "/settings", label: "app.nav.settings", Icon: Settings }
/** The phone dock: the five places people come back to. */
const DOCK = ["/", "/bills", "/pay", "/card", "/activity"]

const COLLAPSED_KEY = "uchi.sidebar.collapsed"
const GET_STARTED_KEY = "uchi.get-started.hidden"

/** Sign in, then back to the page you were on (Home and Sign in itself need no way back). */
function useSignInHref() {
  const href = useHref()
  const path = usePath()
  return path === "/" || path === "/sign-in"
    ? href("/sign-in")
    : `${href("/sign-in")}?next=${encodeURIComponent(path)}`
}

function usePath() {
  const base = useBase()
  const pathname = usePathname() ?? "/"
  return base && pathname.startsWith(base) ? pathname.slice(base.length) || "/" : pathname
}

function useCurrent() {
  const path = usePath()
  return (item: string) =>
    item === "/" ? path === "/" : path === item || path.startsWith(`${item}/`)
}

/**
 * Pages for someone paying someone else (an invoice, a pay link, a tap sticker): they stand alone, like a checkout,
 * with Uchi's mark and nothing of the app around them (Abu, 10 Dec: "it has to feel like you're an external person").
 */
function isPayerPage(path: string) {
  return path.startsWith("/i/") || path.startsWith("/p/") || path.startsWith("/t/")
}

/** A payment and a bill being filled in own the whole page on a phone: no dock under them. */
function isFocused(path: string) {
  return (
    path.startsWith("/payments/") ||
    path.startsWith("/p/") ||
    path.startsWith("/t/") ||
    path.startsWith("/c/") ||
    path.startsWith("/i/") ||
    path === "/invoices/new" ||
    path.startsWith("/email/") ||
    // a new device joining: signed out, one job, nowhere else to go yet
    path.startsWith("/join/") ||
    path === "/connect" ||
    /^\/pay\/[^/]+/.test(path)
  )
}

export function Shell({
  children,
  paused = { paying: false, cards: false, aevumStoppedAt: null },
}: {
  children: ReactNode
  /** Paying or card purchases paused, or Aevum stopped, when the page was drawn; the banner reads it again. */
  paused?: Pauses
}) {
  const [collapsed, setCollapsed] = useState(false)
  const path = usePath()
  useEffect(() => {
    setCollapsed(localStorage.getItem(COLLAPSED_KEY) === "1")
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (e.key !== "[" || e.metaKey || e.ctrlKey || e.altKey) return
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)))
        return
      setCollapsed((c) => {
        localStorage.setItem(COLLAPSED_KEY, c ? "0" : "1")
        return !c
      })
    }
    window.addEventListener("keydown", onKey)
    // the service worker shows the offline page when a navigation can't reach us (and shows pushes)
    navigator.serviceWorker?.register("/sw.js", { scope: "/" }).catch(() => undefined)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  const toggle = () =>
    setCollapsed((c) => {
      localStorage.setItem(COLLAPSED_KEY, c ? "0" : "1")
      return !c
    })
  const focused = isFocused(path)

  if (isPayerPage(path))
    return (
      <div className="min-h-dvh bg-paper text-ink">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[100] focus:rounded-full focus:bg-ink focus:px-5 focus:py-3 focus:text-sm focus:font-semibold focus:text-on-ink"
        >
          {t("app.skip")}
        </a>
        <PausedBanner initial={paused} />
        <header className="mx-auto flex w-full max-w-6xl items-center gap-3 px-4 pt-4 sm:px-6 lg:px-10 lg:pt-6">
          <a href={SITE_ORIGIN} aria-label={t("brand.home")} className="shrink-0">
            <Wordmark className="text-[22px]" />
          </a>
          <TestNetworkChip />
          <LangSelect className="ml-auto h-9" />
        </header>
        <main
          id="main"
          tabIndex={-1}
          className={cn(
            "mx-auto w-full max-w-6xl flex-1 px-4 pt-5 pb-16 outline-none sm:px-6 lg:px-10 lg:pt-8",
            "[:where(&>:not([data-wide]))]:mx-auto [:where(&>:not([data-wide]))]:max-w-2xl",
          )}
        >
          {children}
        </main>
        <Offline />
      </div>
    )

  return (
    <div className="min-h-dvh text-ink lg:flex lg:bg-ink lg:p-2.5">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[100] focus:rounded-full focus:bg-ink focus:px-5 focus:py-3 focus:text-sm focus:font-semibold focus:text-on-ink"
      >
        {t("app.skip")}
      </a>
      <Sidebar collapsed={collapsed} onToggle={toggle} />
      <div className="flex min-h-dvh min-w-0 flex-1 flex-col bg-paper lg:min-h-[calc(100dvh-1.25rem)] lg:rounded-frame">
        <PausedBanner initial={paused} />
        <TopBar />
        {/* desktop: the bell at the top right of the page's frame (phones have it in the top bar) */}
        <div className="hidden items-center justify-end px-10 pt-4 lg:flex">
          <Bell />
        </div>
        <main
          id="main"
          tabIndex={-1}
          className={cn(
            "mx-auto w-full max-w-6xl flex-1 px-4 pt-3 outline-none sm:px-6 lg:px-10 lg:pt-2",
            focused ? "pb-10" : "pb-32 lg:pb-12",
            "[:where(&>:not([data-wide]))]:mx-auto [:where(&>:not([data-wide]))]:max-w-2xl",
          )}
        >
          {children}
        </main>
      </div>
      {focused ? null : <Dock />}
      <Offline />
    </div>
  )
}

// ── Desktop sidebar ─────────────────────────────────────────────────────────────────────────────

function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const href = useHref()
  const current = useCurrent()
  return (
    <aside
      className={cn(
        "sticky top-2.5 hidden h-[calc(100dvh-1.25rem)] shrink-0 flex-col gap-3 py-1 text-on-ink transition-[width] duration-300 ease-(--ease-out) lg:flex",
        collapsed ? "w-[76px] items-center pr-2.5 pl-1" : "w-[260px] pr-3 pl-1",
      )}
    >
      <AccountCard collapsed={collapsed} />
      <nav
        aria-label={t("app.nav.label")}
        className="flex min-h-0 w-full flex-1 flex-col gap-0.5 overflow-y-auto pt-2"
      >
        {ITEMS.map((item) => (
          <RailLink
            key={item.path}
            item={item}
            href={href(item.path)}
            on={current(item.path)}
            collapsed={collapsed}
          />
        ))}
      </nav>
      {collapsed ? null : <SidebarCard />}
      <div className="w-full space-y-0.5">
        <RailLink
          item={SETTINGS}
          href={href(SETTINGS.path)}
          on={current(SETTINGS.path)}
          collapsed={collapsed}
        />
        <div className={cn("flex items-center gap-2 pt-2", collapsed ? "flex-col px-0" : "px-3")}>
          {collapsed ? null : (
            <Link
              href={href("/")}
              aria-label={t("brand.home")}
              className="mr-auto opacity-90 transition-opacity hover:opacity-100"
            >
              <Wordmark className="text-[20px]" />
            </Link>
          )}
          {collapsed ? null : <TestNetworkChip />}
          <button
            type="button"
            onClick={onToggle}
            aria-label={collapsed ? t("app.nav.expand") : t("app.nav.collapse")}
            aria-keyshortcuts="["
            title={`${collapsed ? t("app.nav.expand") : t("app.nav.collapse")} ([)`}
            className="grid size-8 place-items-center rounded-full text-on-ink/70 transition-colors hover:bg-white/10 hover:text-on-ink"
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" aria-hidden />
            ) : (
              <PanelLeftClose className="size-4" aria-hidden />
            )}
          </button>
        </div>
      </div>
    </aside>
  )
}

function RailLink({
  item,
  href,
  on,
  collapsed,
}: {
  item: Item
  href: string
  on: boolean
  collapsed: boolean
}) {
  const label = t(item.label as never)
  return (
    <Link
      href={href}
      aria-current={on ? "page" : undefined}
      title={collapsed ? label : undefined}
      className={cn(
        "relative flex h-10 shrink-0 items-center gap-3 rounded-[14px] text-[15px] transition-colors",
        collapsed ? "w-11 justify-center self-center" : "px-3",
        on
          ? "bg-white/10 font-semibold text-on-ink"
          : "font-medium text-on-ink/65 hover:bg-white/5 hover:text-on-ink",
      )}
    >
      <item.Icon className="size-[18px] shrink-0" aria-hidden />
      <span className={cn(collapsed && "sr-only")}>{label}</span>
      {item.soon && !collapsed ? (
        <span className="ml-auto rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10px] tracking-[0.08em] text-on-ink/60 uppercase">
          {t("app.nav.soon")}
        </span>
      ) : null}
    </Link>
  )
}

/** The top of the sidebar: who you are, what you hold, and the account menu (visitors: Sign in). */
function AccountCard({ collapsed }: { collapsed: boolean }) {
  const me = useMe().data
  const signIn = useSignInHref()
  if (!me?.signedIn) {
    return (
      <Link
        href={signIn}
        title={collapsed ? t("app.account.signIn") : undefined}
        className={cn(
          "flex items-center gap-3 rounded-2xl bg-white/[0.06] transition-colors hover:bg-white/10",
          collapsed ? "size-12 justify-center" : "w-full p-3",
        )}
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white/10">
          <LogIn className="size-[18px]" aria-hidden />
        </span>
        <span className={cn("min-w-0 flex-1", collapsed && "sr-only")}>
          <span className="block font-semibold">{t("app.account.signIn")}</span>
          <span className="block truncate text-sm text-on-ink/60">
            {t("app.account.visitorLine")}
          </span>
        </span>
      </Link>
    )
  }
  const held = me.heldUsd !== "0" ? me.heldUsd : null
  return (
    <AccountMenu align="start" className="w-full">
      <span
        className={cn(
          "flex items-center gap-3 rounded-2xl bg-white/[0.06] text-left transition-colors hover:bg-white/10",
          collapsed ? "size-12 justify-center" : "w-full p-3",
        )}
      >
        <Identicon address={me.address} className="size-10 shrink-0" />
        <span className={cn("min-w-0 flex-1", collapsed && "sr-only")}>
          {/* the name they chose (Settings → Account), else the address */}
          <span className="block truncate font-semibold">
            {me.displayName || shortAddress(me.address)}
          </span>
          <span className="amount block truncate text-sm text-on-ink/65">
            {usd(me.balance ?? me.lastBalance)}
            {held ? ` · ${t("app.balance.held", { amount: usd(held) })}` : ""}
          </span>
        </span>
        {collapsed ? null : <ChevronsUpDown className="size-4 opacity-60" aria-hidden />}
      </span>
    </AccountMenu>
  )
}

/** Above Settings: "Get started" until it's done or hidden, then the card. */
function SidebarCard() {
  const href = useHref()
  const path = usePath()
  const me = useMe().data
  const member = me?.signedIn === true
  const payments = useQuery({ queryKey: keys.payments, queryFn: api.payments, enabled: member })
  const saved = useQuery({ queryKey: keys.savedBills, queryFn: api.savedBills, enabled: member })
  const [hidden, setHidden] = useState(true)
  useEffect(() => setHidden(localStorage.getItem(GET_STARTED_KEY) === "1"), [])

  const steps = [
    {
      label: t("home.checklist.pay"),
      done: (payments.data?.payments.length ?? 0) > 0,
      href: href("/pay"),
    },
    {
      label: t("home.checklist.save"),
      done: (saved.data?.bills.length ?? 0) > 0,
      href: href("/bills"),
    },
  ]
  const doneCount = steps.filter((s) => s.done).length
  // Home, sign-in, the card's own page and a shared card's page already show a card large: one face per screen
  const showsCard =
    path === "/" ||
    path === "/card" ||
    path.startsWith("/card/") ||
    path.startsWith("/c/") ||
    path === "/sign-in"
  if (!member || hidden || doneCount === steps.length)
    return showsCard ? null : <SidebarCardTeaser />
  return (
    <section className="w-full rounded-2xl bg-white/[0.06] p-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold">{t("home.checklist.title")}</p>
        <span className="flex items-center gap-1">
          <span className="font-mono text-[11px] text-on-ink/60">
            {doneCount}/{steps.length}
          </span>
          <button
            type="button"
            aria-label={t("app.checklist.hide")}
            onClick={() => {
              localStorage.setItem(GET_STARTED_KEY, "1")
              setHidden(true)
            }}
            className="hit-44 grid size-6 place-items-center rounded-full text-on-ink/60 hover:bg-white/10"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </span>
      </div>
      <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-white/10">
        <div
          className="h-full rounded-full bg-live transition-[width] duration-500"
          style={{ width: `${(doneCount / steps.length) * 100}%` }}
        />
      </div>
      <ul className="mt-3 space-y-2">
        {steps.map((step) => {
          const body = (
            <span
              className={cn(
                "flex items-center gap-2.5 text-sm",
                step.done ? "text-on-ink/45 line-through" : "font-medium",
              )}
            >
              <span
                className={cn(
                  "grid size-4 shrink-0 place-items-center rounded-full",
                  step.done ? "bg-live" : "ring-1 ring-white/30",
                )}
              >
                {step.done ? <Check className="size-3 text-white" aria-hidden /> : null}
              </span>
              {step.label}
            </span>
          )
          return (
            <li key={step.label}>
              {step.done ? (
                body
              ) : (
                <Link href={step.href} className="hover:underline">
                  {body}
                </Link>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/**
 * The card small: the person's newest live card (else their newest, with its state) and what it has left; the card's
 * promise only before they have one. While their cards load, a quiet face rather than the pitch.
 */
function SidebarCardTeaser() {
  const href = useHref()
  const member = useMe().data?.signedIn === true
  const cards = useQuery({ queryKey: keys.cards, queryFn: api.cards, enabled: member })
  const { mine } = ownCard(cards.data?.cards ?? [])
  if (member && cards.isPending)
    return (
      <div
        aria-hidden
        className="aspect-[1.586] w-full animate-pulse rounded-2xl bg-white/[0.06]"
      />
    )
  if (mine)
    return (
      <Link
        href={href(`/card/${mine.id}`)}
        className="group block w-full rounded-2xl bg-white/[0.06] p-4 transition-colors hover:bg-white/10"
      >
        <span className="flex items-center justify-between">
          <span className="text-sm font-semibold">{t("home.card.row")}</span>
          <ArrowUpRight
            className="size-4 shrink-0 text-on-ink/50 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
            aria-hidden
          />
        </span>
        <CardFace
          name={mine.name}
          last4={mine.last4}
          state={faceState(mine)}
          className="mt-3 ring-1 ring-white/10"
        />
        <span className="mt-2.5 block text-xs text-on-ink/55">{leftLine(mine)}</span>
      </Link>
    )
  return (
    <Link
      href={href("/card")}
      className="group block w-full rounded-2xl bg-white/[0.06] p-4 transition-colors hover:bg-white/10"
    >
      <span className="flex items-center justify-between">
        <span className="text-sm font-semibold">{t("home.card.title")}</span>
        <ArrowUpRight
          className="size-4 shrink-0 text-on-ink/50 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
          aria-hidden
        />
      </span>
      <CardFace className="mt-3 ring-1 ring-white/10" />
      <span className="mt-2.5 block text-xs text-on-ink/55">{t("home.card.body")}</span>
    </Link>
  )
}

// ── Phone top bar and dock ──────────────────────────────────────────────────────────────────────

function TopBar() {
  const href = useHref()
  const path = usePath()
  const me = useMe().data
  const signIn = useSignInHref()
  const held = me?.signedIn && me.heldUsd !== "0" ? me.heldUsd : null
  return (
    <header className="sticky top-0 z-30 flex items-center gap-2 bg-paper/85 px-4 pt-[max(env(safe-area-inset-top),0.75rem)] pb-2 backdrop-blur-md sm:px-6 lg:hidden">
      <Link href={href("/")} aria-label={t("brand.home")} className="hit-44">
        <Wordmark />
      </Link>
      <TestNetworkChip className="ml-1" />
      <div className="ml-auto flex items-center gap-1.5 xs:gap-3">
        {me?.signedIn ? (
          <div className="text-right leading-tight whitespace-nowrap">
            <p className="amount font-display text-[16px] font-semibold tracking-[-0.02em]">
              {usd(me.balance ?? me.lastBalance)}
            </p>
            {/* under 360 px only the balance: held stays on Home and in the account menu */}
            {held ? (
              <p className="amount hidden text-[12px] text-mute xs:block">
                {t("app.balance.held", { amount: usd(held) })}
              </p>
            ) : null}
          </div>
        ) : null}
        {me?.signedIn ? <Bell /> : null}
        {me?.signedIn ? (
          <AccountMenu align="end">
            <span className="block rounded-full ring-1 ring-rule">
              <Identicon address={me.address} className="size-9" />
            </span>
          </AccountMenu>
        ) : (
          <>
            <LangSelect className="h-9" />
            {path === "/sign-in" || path.startsWith("/join/") ? null : (
              <Link
                href={signIn}
                className="inline-flex h-9 items-center rounded-full bg-ink px-4 text-[14px] font-semibold text-on-ink"
              >
                {t("app.account.signIn")}
              </Link>
            )}
          </>
        )}
      </div>
    </header>
  )
}

function Dock() {
  const href = useHref()
  const current = useCurrent()
  return (
    <nav
      aria-label={t("app.nav.label")}
      className="fixed inset-x-0 bottom-0 z-40 flex justify-center px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden"
    >
      <ul className="flex h-[62px] items-center gap-0.5 rounded-full bg-ink px-2 text-on-ink shadow-dock xs:gap-1">
        {DOCK.map((path) => {
          const item = ITEMS.find((i) => i.path === path) as Item
          const on = current(path)
          const label = t(item.label as never)
          return (
            <li key={path}>
              <Link
                href={href(path)}
                aria-label={label}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "flex h-12 min-w-12 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-semibold transition-colors duration-200 xs:min-w-14",
                  on ? "bg-on-ink text-ink" : "text-on-ink/65 hover:text-on-ink",
                )}
              >
                <item.Icon className="size-5" aria-hidden />
                {on ? <span className="max-xs:hidden">{label}</span> : null}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

// ── The account menu ────────────────────────────────────────────────────────────────────────────

function AccountMenu({
  children,
  align,
  className,
}: {
  children: ReactNode
  align: "start" | "end"
  className?: string
}) {
  const href = useHref()
  const router = useRouter()
  const qc = useQueryClient()
  const me = useMe().data
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false)
    document.addEventListener("mousedown", away)
    document.addEventListener("keydown", esc)
    return () => {
      document.removeEventListener("mousedown", away)
      document.removeEventListener("keydown", esc)
    }
  }, [open])
  if (!me?.signedIn) return null

  const row =
    "flex h-11 w-full items-center gap-3 rounded-xl px-3 text-[15px] font-medium text-ink transition-colors hover:bg-paper"
  return (
    <div ref={box} className={cn("relative", className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={t("app.account.menu")}
        onClick={() => setOpen((o) => !o)}
        className="block w-full rounded-2xl"
      >
        {children}
      </button>
      {open ? (
        <div
          role="menu"
          className={cn(
            "absolute top-[calc(100%+8px)] z-50 w-[288px] rounded-2xl border border-rule bg-card p-1.5 text-ink shadow-pop",
            align === "start" ? "left-0" : "right-0",
          )}
        >
          <div className="flex items-center gap-3 p-2.5">
            <Identicon address={me.address} className="size-11" />
            <div className="min-w-0">
              <p className="truncate font-semibold">{me.displayName || t("app.account.name")}</p>
              <p className="digits text-[13px] text-mute">{shortAddress(me.address)}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 px-2.5 pb-2.5">
            <CopyButton
              text={me.address}
              label={t("app.account.copy")}
              done={t("app.account.copied")}
            />
            <a
              href={`${AEVUM_EXPLORER_URL}/address/${me.address}`}
              target="_blank"
              rel="noreferrer"
              className="hit-44 inline-flex h-9 items-center gap-1.5 rounded-full border border-rule px-3.5 text-[14px] font-semibold hover:bg-paper"
            >
              {t("app.account.explorer")}
              <ArrowUpRight className="size-3.5" aria-hidden />
              <span className="sr-only">{t("app.newTab")}</span>
            </a>
          </div>
          <div className="mx-2 my-1 h-px bg-rule" />
          {/* phones: the dock holds five places; Invoices and Autopay are reached from here (lg has the sidebar) */}
          <Link
            role="menuitem"
            href={href("/invoices")}
            onClick={() => setOpen(false)}
            className={cn(row, "lg:hidden")}
          >
            <FileText className="size-4" aria-hidden />
            {t("app.nav.invoices")}
          </Link>
          <Link
            role="menuitem"
            href={href("/autopay")}
            onClick={() => setOpen(false)}
            className={cn(row, "lg:hidden")}
          >
            <Repeat className="size-4" aria-hidden />
            {t("app.nav.autopay")}
          </Link>
          <Link
            role="menuitem"
            href={href("/settings")}
            onClick={() => setOpen(false)}
            className={row}
          >
            <Settings className="size-4" aria-hidden />
            {t("app.nav.settings")}
          </Link>
          {/* how every screen works, on the docs' own host */}
          <a
            role="menuitem"
            href={`${DOCS_ORIGIN}/docs/guide`}
            target="_blank"
            rel="noreferrer"
            onClick={() => setOpen(false)}
            className={row}
          >
            <BookOpen className="size-4" aria-hidden />
            {t("nav.docs")}
            <span className="sr-only">{t("app.newTab")}</span>
          </a>
          <div className="px-1.5 py-1.5">
            <LangChoices />
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={async () => {
              await api.signOut().catch(() => undefined)
              qc.setQueryData(keys.me, { signedIn: false })
              qc.removeQueries({ queryKey: keys.payments })
              setOpen(false)
              router.push(href("/"))
            }}
            className={row}
          >
            <LogOut className="size-4" aria-hidden />
            {t("app.account.signOut")}
          </button>
        </div>
      ) : null}
    </div>
  )
}

function Offline() {
  const [offline, setOffline] = useState(false)
  useEffect(() => {
    const set = () => setOffline(!navigator.onLine)
    set()
    window.addEventListener("online", set)
    window.addEventListener("offline", set)
    return () => {
      window.removeEventListener("online", set)
      window.removeEventListener("offline", set)
    }
  }, [])
  if (!offline) return null
  return (
    <div
      role="status"
      className="fixed inset-x-4 top-3 z-50 mx-auto flex max-w-md items-center gap-2 rounded-full bg-ink px-4 py-2.5 text-[14px] text-on-ink shadow-dock"
    >
      <WifiOff className="size-4 shrink-0" aria-hidden />
      {t("app.offline")}
    </div>
  )
}
