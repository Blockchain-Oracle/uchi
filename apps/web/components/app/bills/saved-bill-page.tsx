"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { LinkView, PrivatePayment, SavedBillView, StickerView } from "@uchi/api"
import { NO_SCHEDULE_KINDS, STICKER_KINDS } from "@uchi/config"
import { t, tMaybe } from "@uchi/i18n"
import {
  ArrowLeft,
  BadgeCheck,
  CalendarClock,
  ChevronRight,
  Nfc,
  Pencil,
  RefreshCw,
  Send,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { AutoPill } from "@/components/app/autopay/auto-page"
import { AutoSetup } from "@/components/app/autopay/auto-setup"
import { StickerSheet } from "@/components/app/bills/sticker-sheet"
import { left } from "@/components/app/links/bill-card"
import { PaymentRow } from "@/components/app/payment-row"
import { BillLine } from "@/components/ui/bill-line"
import { BillerLogo, billerName } from "@/components/ui/biller"
import { Button, ButtonLink } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { CopyButton } from "@/components/ui/copy"
import { Panel, SectionTitle, Skeleton } from "@/components/ui/panel"
import { Sheet } from "@/components/ui/sheet"
import { autoLive, autoStatus, runAmount, runDate, scheduleWords } from "@/lib/app/auto"
import { useHref } from "@/lib/app/base"
import { api, keys } from "@/lib/app/client"
import { billAmount, dateTime, fours, usd } from "@/lib/app/format"

/**
 * A saved bill (surfaces/web-app.md § a saved bill): its name as the biller gives it now, Pay and Ask someone to
 * pay, Automatic (its auto top-up, the AI apps that may pay it), every token it got, its payments and pay links,
 * rename and delete.
 */
export function SavedBillPage({ id }: { id: string }) {
  const href = useHref()
  const q = useQuery({
    queryKey: keys.savedBill(id),
    queryFn: () => api.savedBill(id),
    retry: false,
  })
  const b = q.data?.bill

  if (q.isPending) return <PageSkeleton />
  if (!b)
    return (
      <Panel className="mt-6 text-center">
        <p className="font-display text-[20px] font-semibold">{t("bill.notFound")}</p>
        <ButtonLink href={href("/bills")} variant="secondary" className="mt-4">
          {t("bill.back")}
        </ButtonLink>
      </Panel>
    )
  return <Bill b={b} />
}

function Bill({ b }: { b: SavedBillView }) {
  const href = useHref()
  const qc = useQueryClient()
  const pay = new URLSearchParams({
    biller: b.serviceId,
    number: b.number,
    ...(b.variant ? { variant: b.variant } : {}),
    ok: "1",
  })
  const refresh = () => qc.invalidateQueries({ queryKey: keys.savedBill(b.id) })
  const tokens = b.payments.filter((p) => p.status === "delivered" && p.secrets?.token)
  const [now, setNow] = useState<Check | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [sticker, setSticker] = useState<{ open: boolean; start: StickerView | null }>({
    open: false,
    start: null,
  })
  const stickers = (STICKER_KINDS as readonly string[]).includes(b.kind)
  const shown = now?.name ?? b.nameNow
  // D-S04-6: a name the biller gives differently stops Pay and Ask until the owner confirms it
  const changed =
    now?.changed ?? (b.nameNow !== null && b.verifiedName !== null && b.nameNow !== b.verifiedName)

  return (
    <div className="flex flex-col gap-6 pb-6">
      <Link
        href={href("/bills")}
        className="flex w-fit items-center gap-2 text-[14px] font-semibold text-mute hover:text-ink"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {t("bill.back")}
      </Link>

      <Panel className="flex flex-col gap-5">
        <div className="flex items-start gap-4">
          <BillerLogo serviceId={b.serviceId} kind={b.kind} size="size-14" />
          <div className="min-w-0 flex-1">
            <Label b={b} onSaved={refresh} />
            <BillLine
              parts={[billerName(b.serviceId)]}
              last4={b.number.slice(-4)}
              className="mt-1 text-[14px] text-mute"
            />
          </div>
        </div>
        <Name
          b={b}
          now={now}
          setNow={setNow}
          shown={shown}
          changed={changed}
          onChanged={refresh}
          onDelete={() => setDeleting(true)}
        />
        {changed ? (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button size="lg" disabled className="sm:flex-1">
              {t("bill.pay")}
            </Button>
            <Button variant="quiet" size="lg" disabled className="sm:flex-1">
              <Send className="size-4" aria-hidden />
              {t("bill.ask")}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row">
            <ButtonLink href={`${href(`/pay/${b.kind}`)}?${pay}`} size="lg" className="sm:flex-1">
              {t("bill.pay")}
            </ButtonLink>
            <ButtonLink
              href={`${href(`/pay/${b.kind}`)}?${pay}&ask=1&saved=${b.id}`}
              variant="quiet"
              size="lg"
              className="sm:flex-1"
            >
              <Send className="size-4" aria-hidden />
              {t("bill.ask")}
            </ButtonLink>
          </div>
        )}
      </Panel>

      {!NO_SCHEDULE_KINDS.includes(b.kind) ? <Automatic b={b} /> : null}

      {tokens.length > 0 ? <Tokens tokens={tokens} /> : null}

      <section className="flex flex-col gap-3">
        <SectionTitle>{t("bill.payments")}</SectionTitle>
        {b.payments.length ? (
          <ul className="divide-y divide-rule overflow-hidden rounded-xl border border-rule bg-card">
            {b.payments.map((p) => (
              <PaymentRow key={p.id} p={p} />
            ))}
          </ul>
        ) : (
          <p className="text-[15px] text-mute">{t("bill.payments.empty")}</p>
        )}
      </section>

      {b.links.length ? <Links links={b.links} /> : null}

      {stickers ? (
        <Stickers
          b={b}
          onMake={() => setSticker({ open: true, start: null })}
          onLock={(s) => setSticker({ open: true, start: s })}
          onChange={refresh}
        />
      ) : null}
      {stickers ? (
        <StickerSheet
          open={sticker.open}
          onClose={() => setSticker({ open: false, start: null })}
          bill={b}
          start={sticker.start}
          onChange={refresh}
        />
      ) : null}

      <Delete b={b} open={deleting} setOpen={setDeleting} />
    </div>
  )
}

/**
 * Automatic (acceptance/S06.md D-S06-9): this bill's auto top-up, or Turn on; and the AI apps whose allowance may pay
 * it.
 */
function Automatic({ b }: { b: SavedBillView }) {
  const href = useHref()
  const [open, setOpen] = useState(false)
  const autos = useQuery({ queryKey: keys.autos, queryFn: api.autos })
  const list = useQuery({ queryKey: keys.savedBills, queryFn: api.savedBills })
  const auto = (autos.data?.autoTopups ?? []).find((a) => a.bill.id === b.id && autoLive(a))
  const apps = list.data?.bills.find((x) => x.id === b.id)?.badges?.aiApps ?? []
  const last = b.payments.find((p) => p.status === "delivered" && !p.plan)
  return (
    <section className="flex flex-col gap-3">
      <SectionTitle>{t("bill.auto.title")}</SectionTitle>
      {autos.isPending ? (
        <Skeleton className="h-20 w-full rounded-xl" />
      ) : auto ? (
        <Link
          href={href(`/autopay/${auto.id}`)}
          className="flex items-center gap-3 rounded-xl border border-rule bg-card p-4 transition-colors hover:bg-paper sm:p-5"
        >
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-wash">
            <CalendarClock className="size-5" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">
                {runAmount(auto)} · {scheduleWords(auto.schedule)}
              </span>
              <AutoPill status={autoStatus(auto)} />
            </span>
            <span className="block text-body-sm text-mute">
              {auto.nextRunAt && auto.state === "active"
                ? t("autopay.auto.next", { date: runDate(auto.nextRunAt) })
                : t("auto.terms.capLine", { cap: usd(auto.ceiling) })}
            </span>
          </span>
          <ChevronRight className="size-5 shrink-0 text-mute" aria-hidden />
        </Link>
      ) : (
        <Panel className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <p className="min-w-0 flex-1 text-body-md text-pretty text-mute">{t("bill.auto.none")}</p>
          <Button variant="secondary" onClick={() => setOpen(true)}>
            <CalendarClock className="size-4" aria-hidden />
            {t("payment.auto.cta")}
          </Button>
        </Panel>
      )}
      {apps.length ? (
        <ul className="flex flex-wrap gap-2">
          {apps.map((a) => (
            <li key={a.grantId}>
              <Link
                href={href(`/autopay/${a.grantId}`)}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-wash px-3 text-[13px] font-semibold hover:bg-rule"
              >
                {t("bills.badge.ai", { app: a.appName })}
                <ChevronRight className="size-3.5" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      <AutoSetup
        open={open}
        onClose={() => setOpen(false)}
        bill={{
          id: b.id,
          label: b.label,
          kind: b.kind,
          serviceId: b.serviceId,
          last4: b.number.slice(-4),
          verifiedName: b.verifiedName,
        }}
        prefill={{ kobo: last?.kobo ?? null }}
      />
    </section>
  )
}

/** The label, renamed in place. */
function Label({ b, onSaved }: { b: SavedBillView; onSaved: () => void }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(b.label)
  const [busy, setBusy] = useState(false)
  const qc = useQueryClient()
  if (!editing)
    return (
      <div className="flex items-center gap-2">
        <h1 className="min-w-0 truncate font-display text-[26px] leading-tight font-semibold tracking-[-0.03em]">
          {b.label}
        </h1>
        <button
          type="button"
          onClick={() => {
            setValue(b.label)
            setEditing(true)
          }}
          aria-label={t("bill.rename")}
          className="hit-44 grid size-8 shrink-0 place-items-center rounded-full text-mute hover:bg-wash hover:text-ink"
        >
          <Pencil className="size-4" aria-hidden />
        </button>
      </div>
    )
  const save = async () => {
    const label = value.trim()
    if (!label) return
    setBusy(true)
    try {
      await api.renameBill(b.id, label)
      void qc.invalidateQueries({ queryKey: keys.savedBills })
      onSaved()
      setEditing(false)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        maxLength={40}
        aria-label={t("bill.rename")}
        // biome-ignore lint/a11y/noAutofocus: the person just pressed Rename
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        className="h-11 min-w-0 flex-1 rounded-md border border-input bg-card px-3 text-[17px] font-semibold outline-none focus:border-ink focus:ring-3 focus:ring-ink/15"
      />
      <Button type="submit" size="sm" busy={busy}>
        {t("bill.rename.save")}
      </Button>
      <Button size="sm" variant="quiet" onClick={() => setEditing(false)} disabled={busy}>
        {t("bill.rename.cancel")}
      </Button>
    </form>
  )
}

type Check = { name: string | null; changed: boolean; condition: string | null }

/** The name as saved, when it was last checked, Check again; a changed name stops here with Confirm or Delete. */
function Name({
  b,
  now,
  setNow,
  shown,
  changed,
  onChanged,
  onDelete,
}: {
  b: SavedBillView
  now: Check | null
  setNow: (c: Check | null) => void
  shown: string | null
  changed: boolean
  onChanged: () => void
  onDelete: () => void
}) {
  const [busy, setBusy] = useState(false)
  const check = async () => {
    setBusy(true)
    try {
      setNow(await api.checkBill(b.id))
      onChanged()
    } finally {
      setBusy(false)
    }
  }
  const confirm = async () => {
    setBusy(true)
    try {
      await api.confirmBill(b.id)
      setNow(null)
      onChanged()
    } finally {
      setBusy(false)
    }
  }
  if (!b.verifiedName && !shown) return null
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-paper px-4 py-3">
        <div className="flex min-w-0 items-start gap-2">
          {changed ? null : (
            <BadgeCheck className="mt-1 size-4 shrink-0 text-delivered" aria-hidden />
          )}
          <div className="min-w-0">
            <p
              className={
                changed ? "truncate font-semibold text-mute line-through" : "truncate font-semibold"
              }
            >
              {b.verifiedName ?? shown}
            </p>
            {b.checkedAt && !changed ? (
              <p className="text-[13px] text-mute">
                {t("bill.checked", { date: dateTime(b.checkedAt) })}
              </p>
            ) : null}
          </div>
        </div>
        <Button variant="quiet" size="sm" busy={busy} onClick={() => void check()}>
          {busy ? null : <RefreshCw className="size-3.5" aria-hidden />}
          {t("bill.checkAgain")}
        </Button>
      </div>
      {now?.condition ? <ConditionLine id={now.condition} /> : null}
      {changed && shown ? (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-2xl bg-warning-surface px-4 py-3.5 text-warning"
        >
          <p className="text-[15px] font-medium">
            {t("bill.nameChanged", { biller: billerName(b.serviceId), name: shown })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void confirm()}>
              {t("bill.confirm")}
            </Button>
            <Button size="sm" variant="quiet" disabled={busy} onClick={onDelete}>
              {t("bill.delete")}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

/** Every token, newest first, each with Copy: the token finder. */
function Tokens({ tokens }: { tokens: PrivatePayment[] }) {
  const href = useHref()
  return (
    <section className="flex flex-col gap-3">
      <div>
        <SectionTitle>{t("bill.tokens")}</SectionTitle>
        <p className="mt-1 text-[14px] text-mute">{t("bill.tokens.line")}</p>
      </div>
      <ul className="flex flex-col gap-2">
        {tokens.map((p) => (
          <li
            key={p.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rule bg-card p-4"
          >
            <div className="min-w-0">
              <p className="digits text-[18px] font-semibold tracking-[0.04em]">
                {fours(p.secrets?.token ?? "")}
              </p>
              <Link
                href={href(`/payments/${p.id}`)}
                className="text-[13px] text-mute hover:text-ink hover:underline"
              >
                {billAmount(p.kobo, p.serviceId)}
                {p.secrets?.units ? ` · ${t("bill.token.units", { units: p.secrets.units })}` : ""}{" "}
                · {dateTime(p.createdAt)}
              </Link>
            </div>
            <CopyButton text={p.secrets?.token ?? ""} />
          </li>
        ))}
      </ul>
    </section>
  )
}

/** This bill's pay links: where each stands, opened on its own page. */
function Links({ links }: { links: LinkView[] }) {
  const href = useHref()
  return (
    <section className="flex flex-col gap-3">
      <SectionTitle>{t("bill.links")}</SectionTitle>
      <ul className="divide-y divide-rule overflow-hidden rounded-xl border border-rule bg-card">
        {links.map((l) => (
          <li key={l.id}>
            <Link
              href={href(`/p/${l.id}`)}
              className="flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-paper"
            >
              <span className="min-w-0">
                <span className="block font-semibold">
                  {billAmount(l.bill.kobo, l.bill.serviceId)}
                </span>
                <span className="block truncate text-[13px] text-mute">
                  {l.askedBy}
                  {l.note ? ` · ${l.note}` : ""}
                </span>
              </span>
              <span className="text-[13px] whitespace-nowrap text-mute">
                {l.state === "open"
                  ? t("link.owner.open", { left: left(Date.parse(l.expiresAt), Date.now()) })
                  : (tMaybe(`link.owner.${l.state}`) ?? l.state)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Its tap stickers: locked or not, turned off or reported; Make one, Lock one, Turn one off. */
function Stickers({
  b,
  onMake,
  onLock,
  onChange,
}: {
  b: SavedBillView
  onMake: () => void
  onLock: (s: StickerView) => void
  onChange: () => void
}) {
  const [off, setOff] = useState<StickerView | null>(null)
  const [busy, setBusy] = useState(false)
  const revoke = async () => {
    if (!off) return
    setBusy(true)
    try {
      await api.markSticker(off.id, "revoked")
      onChange()
      setOff(null)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <SectionTitle>{t("sticker.list")}</SectionTitle>
        <Button variant="quiet" size="sm" onClick={onMake}>
          <Nfc className="size-4" aria-hidden />
          {t("sticker.make")}
        </Button>
      </div>
      {b.stickers.length ? (
        <ul className="divide-y divide-rule overflow-hidden rounded-xl border border-rule bg-card">
          {b.stickers.map((s) => (
            <li
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
            >
              <div className="min-w-0">
                <p className="truncate font-semibold">
                  {s.label}
                  {s.presetKobo ? (
                    <span className="font-normal text-mute">
                      {" "}
                      · {billAmount(s.presetKobo, b.serviceId)}
                    </span>
                  ) : null}
                </p>
                <p
                  className={
                    s.reportedAt && !s.revokedAt
                      ? "text-[13px] font-medium text-warning"
                      : "text-[13px] text-mute"
                  }
                >
                  {s.revokedAt
                    ? t("sticker.state.revoked", { date: dateTime(s.revokedAt) })
                    : s.reportedAt
                      ? s.reports > 1
                        ? t("sticker.state.reported", { count: String(s.reports) })
                        : t("sticker.state.reportedOnce")
                      : s.lockedAt
                        ? t("sticker.state.locked")
                        : s.writtenAt
                          ? t("sticker.state.unlocked")
                          : t("sticker.state.unwritten")}
                </p>
              </div>
              {s.revokedAt ? null : (
                <div className="flex gap-2">
                  {s.lockedAt ? null : (
                    <Button variant="secondary" size="sm" onClick={() => onLock(s)}>
                      {s.writtenAt ? t("sticker.lock") : t("sticker.write")}
                    </Button>
                  )}
                  <Button variant="quiet" size="sm" onClick={() => setOff(s)}>
                    {t("sticker.revoke")}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[15px] text-mute">{t(`sticker.line.${b.kind as "electricity"}`)}</p>
      )}
      <Sheet
        open={off !== null}
        onClose={() => setOff(null)}
        title={t("sticker.revoke.title", { label: off?.label ?? "" })}
        locked={busy}
      >
        <div className="flex flex-col gap-4">
          <p className="text-[15px] text-body">{t("sticker.revoke.body")}</p>
          <Button size="lg" className="w-full" busy={busy} onClick={() => void revoke()}>
            {t("sticker.revoke")}
          </Button>
          <Button variant="quiet" className="w-full" disabled={busy} onClick={() => setOff(null)}>
            {t("sticker.revoke.keep")}
          </Button>
        </div>
      </Sheet>
    </section>
  )
}

function Delete({
  b,
  open,
  setOpen,
}: {
  b: SavedBillView
  open: boolean
  setOpen: (open: boolean) => void
}) {
  const [busy, setBusy] = useState(false)
  const router = useRouter()
  const href = useHref()
  const qc = useQueryClient()
  const go = async () => {
    setBusy(true)
    try {
      await api.deleteBill(b.id)
      await qc.invalidateQueries({ queryKey: keys.savedBills })
      router.replace(href("/bills"))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="border-t border-rule pt-5">
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {t("bill.delete")}
        </Button>
      </div>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={t("bill.delete.title", { label: b.label })}
        locked={busy}
      >
        <div className="flex flex-col gap-4">
          <p className="text-[15px] text-body">{t("bill.delete.body")}</p>
          <Button size="lg" className="w-full" busy={busy} onClick={() => void go()}>
            {t("bill.delete")}
          </Button>
          <Button variant="quiet" className="w-full" disabled={busy} onClick={() => setOpen(false)}>
            {t("bill.delete.keep")}
          </Button>
        </div>
      </Sheet>
    </>
  )
}

function PageSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <Skeleton className="h-5 w-28" />
      <Skeleton className="h-56 w-full rounded-xl" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  )
}
