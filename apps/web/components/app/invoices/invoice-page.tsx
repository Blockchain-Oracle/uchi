"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { InvoiceSenderView } from "@uchi/api"
import { AEVUM_EXPLORER_URL } from "@uchi/config"
import { formatNaira, nairaAbout } from "@uchi/core"
import { t } from "@uchi/i18n"
import {
  ArrowLeft,
  ArrowUpRight,
  Ban,
  BellRing,
  Check,
  ClockAlert,
  Copy,
  CreditCard,
  Ellipsis,
  FileDown,
  FlaskConical,
  PencilLine,
  ScanFace,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Undo2,
  Zap,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"
import { LinkShare } from "@/components/app/links/share"
import { useMe } from "@/components/app/providers"
import { Button, ButtonLink } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { CopyButton } from "@/components/ui/copy"
import { LiveDot, Panel, SectionTitle, Skeleton } from "@/components/ui/panel"
import { Sheet } from "@/components/ui/sheet"
import { Switch } from "@/components/ui/switch"
import { useHref } from "@/lib/app/base"
import { api, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { shortAddress, usd, when } from "@/lib/app/format"
import { useLinkUrl } from "@/lib/app/link-url"
import { useLive } from "@/lib/app/live"
import { signHash, useMethodName } from "@/lib/app/passkey"
import { InvoicePaper, paperDate } from "./paper"
import { InvoicePill } from "./pill"

type Note = { id: string; values: Record<string, string> }
type SheetId = "share" | "cancel" | "back" | null

/**
 * The sender's own invoice (DESIGN.md § Invoices): an ink card with what's owed and the next moves (Share, Remind now,
 * the menu with the PDF, a corrected copy, a duplicate and Cancel), the paper as the client sees it, and beside it
 * what happened, step by step, with the next reminder and the link. Paid: the dollars are in the account, with Pay a
 * bill, Your card and Give it back. Live while the client opens and pays it.
 */
export function InvoicePage({ id }: { id: string }) {
  const href = useHref()
  const router = useRouter()
  const me = useMe().data
  const q = useQuery({
    queryKey: keys.invoice(id),
    queryFn: () => api.invoice(id),
    enabled: me?.signedIn === true,
    retry: false,
  })
  const v = q.data
  // a draft is edited on New invoice
  useEffect(() => {
    if (v?.status === "draft") router.replace(href(`/invoices/new?draft=${id}`))
  }, [v?.status, id, href, router])
  // a give-back settles a moment after its send returns: the page keeps listening until it reads Given back
  const [givingBack, setGivingBack] = useState(false)
  const state = v?.view?.state
  useEffect(() => {
    if (state === "refunded") setGivingBack(false)
  }, [state])
  const done = v ? ["paid", "refunded", "cancelled"].includes(state ?? "") && !givingBack : false
  useLive(v && v.status !== "draft" ? `invoice=${id}` : null, () => void q.refetch(), {
    poll: async () => void (await q.refetch()),
    done,
  })

  if (me && !me.signedIn)
    return (
      <Panel className="flex flex-col items-center gap-3 px-6 py-14 text-center">
        <p className="font-display text-[22px] font-semibold tracking-[-0.03em]">
          {t("invoice.page.signIn")}
        </p>
        <ButtonLink href={`${href("/sign-in")}?next=${encodeURIComponent(`/invoices/${id}`)}`}>
          {t("invoices.visitor.cta")}
        </ButtonLink>
      </Panel>
    )
  if (q.isError)
    return (
      <Panel className="flex flex-col items-center gap-3 px-6 py-14 text-center">
        <p className="font-display text-[22px] font-semibold tracking-[-0.03em]">
          {t("invoice.page.missing")}
        </p>
        <ButtonLink href={href("/invoices")} variant="secondary">
          {t("invoice.new.back")}
        </ButtonLink>
      </Panel>
    )
  if (!v?.view || v.status === "draft")
    return (
      <div data-wide className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        <Skeleton className="h-12 w-64" />
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-72 rounded-xl" />
          <Skeleton className="h-72 rounded-xl" />
        </div>
      </div>
    )
  return <Loaded v={v} refetch={() => void q.refetch()} onGivingBack={() => setGivingBack(true)} />
}

function Loaded({
  v,
  refetch,
  onGivingBack,
}: {
  v: InvoiceSenderView
  refetch: () => void
  onGivingBack: () => void
}) {
  const href = useHref()
  const router = useRouter()
  const qc = useQueryClient()
  const method = useMethodName()
  const uid = useId()
  const view = v.view as NonNullable<InvoiceSenderView["view"]>
  const paper = view.paper
  const url = useLinkUrl(v.id, "i")
  const rate = useQuery({ queryKey: keys.rate, queryFn: api.rate, staleTime: 30_000 })
  const [sheet, setSheet] = useState<SheetId>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const state = view.signature === "invalid" ? "broken" : view.state
  const live = ["open", "overdue", "paying"].includes(view.state)
  const client = paper?.to.name ?? ""
  const number = paper?.number ?? ""
  const opened = v.timeline.find((e) => e.kind === "opened")

  const say = (s: string) => {
    setSaid(s)
    setTimeout(() => setSaid(null), 4000)
  }
  const fail = (n: Note) => {
    setBusy(null)
    setNote(n)
  }

  async function remind(test = false) {
    setBusy(test ? "test" : "remind")
    setNote(null)
    const r = await api.invoiceRemind(v.id, test).catch(() => null)
    setBusy(null)
    if (r?.kind === "queued") {
      say(t(test ? "invoice.page.testSent" : "invoice.page.reminded"))
      refetch()
    } else if (r?.kind === "condition") setNote({ id: r.id, values: r.values })
    else setNote({ id: "system", values: {} })
  }
  async function reminders(on: boolean) {
    setBusy("reminders")
    const r = await api.invoiceReminders(v.id, on).catch(() => null)
    setBusy(null)
    if (r?.kind === "condition") setNote({ id: r.id, values: r.values })
    refetch()
  }
  async function copy(correct: boolean) {
    setBusy(correct ? "correct" : "duplicate")
    const r = await api.invoiceCopy(v.id, correct).catch(() => null)
    if (r?.kind === "saved") {
      void qc.invalidateQueries({ queryKey: keys.invoices })
      router.push(href(`/invoices/new?draft=${r.id}`))
      return
    }
    fail(r?.kind === "condition" ? { id: r.id, values: r.values } : { id: "system", values: {} })
  }
  async function cancel() {
    setBusy("cancel")
    setNote(null)
    const p = await api.invoiceCancelPrepare(v.id).catch(() => null)
    if (!p) return fail({ id: "system", values: {} })
    if (p.kind === "condition") return fail(p)
    const s = await signHash(p)
    if (!s.ok) {
      void api.invoiceOpCancel(p.userOpHash).catch(() => undefined)
      return fail({ id: s.reason === "cancelled" ? "signature-cancelled" : "system", values: {} })
    }
    const out = await api.invoiceOpSubmit(p.userOpHash, s.value).catch(() => null)
    if (out?.kind === "sent" && out.status !== "failed") {
      setBusy(null)
      setSheet(null)
      void qc.invalidateQueries({ queryKey: keys.invoices })
      refetch()
      return
    }
    if (out?.kind === "condition") return fail(out)
    fail({ id: "system", values: {} })
  }
  async function giveBack() {
    if (!view.paid) return
    setBusy("back")
    setNote(null)
    const p = await api.sendBack(v.id, view.paid.payer, view.amount).catch(() => null)
    if (!p) return fail({ id: "system", values: {} })
    if (p.kind === "condition") return fail({ id: p.id, values: p.values })
    const s = await signHash(p)
    if (!s.ok) {
      void api.sendCancel(p.userOpHash).catch(() => undefined)
      return fail({ id: s.reason === "cancelled" ? "signature-cancelled" : "system", values: {} })
    }
    const out = await api.sendSubmit(p.userOpHash, s.value).catch(() => null)
    if (out?.kind === "sent") {
      setBusy(null)
      setSheet(null)
      say(t("invoice.page.givenBack"))
      void qc.invalidateQueries({ queryKey: keys.me })
      onGivingBack()
      refetch()
      return
    }
    if (out?.kind === "condition") return fail({ id: out.id, values: out.values })
    fail({ id: "system", values: {} })
  }

  const naira =
    rate.data && view.amount !== "0"
      ? formatNaira(
          nairaAbout(BigInt(view.amount), {
            scaled: BigInt(rate.data.scaled),
            decimals: rate.data.decimals,
          }),
        )
      : null
  const canRemind = live && Boolean(v.clientEmail) && !v.clientStopped
  const signedAt = v.timeline.find((e) => e.kind === "signed")?.at

  return (
    <div data-wide className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <div className="flex items-start gap-3">
        <Link
          href={href("/invoices")}
          aria-label={t("invoice.new.back")}
          className="grid size-11 shrink-0 place-items-center rounded-full bg-wash hover:bg-rule"
        >
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-page-title">
              {t("invoice.paper.number", { number })}
            </h1>
            <InvoicePill state={state} />
          </div>
          <p className="mt-1.5 text-body-sm text-mute">
            {client}
            {signedAt
              ? ` · ${t("invoice.page.signedOn", { date: paperDate(signedAt.slice(0, 10), { year: false }) })}`
              : ""}
          </p>
        </div>
      </div>

      {said ? (
        <p
          role="status"
          className="flex items-center gap-2 text-body-sm font-semibold text-delivered"
        >
          <Check className="size-4" aria-hidden />
          {said}
        </p>
      ) : null}
      {note && sheet === null ? <ConditionLine id={note.id} values={note.values} /> : null}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
        <div className="flex min-w-0 flex-col gap-4">
          {state === "broken" ? (
            <section className="flex flex-col gap-2 rounded-xl bg-danger-surface p-6">
              <p className="flex items-center gap-2 font-semibold text-danger">
                <ShieldAlert className="size-5" aria-hidden />
                {t("invoice.page.broken.title")}
              </p>
              <p className="text-body-sm text-[#6b2318]">{t("invoice.page.broken.body")}</p>
            </section>
          ) : live ? (
            <InkCard
              label={t("invoice.page.owedBy", { client })}
              money={usd(view.amount)}
              line={[
                view.state === "overdue"
                  ? t("invoice.page.overdueLine", {
                      due: paperDate(paper?.due ?? "", { year: false }),
                      n: view.daysOverdue,
                    })
                  : paper?.due
                    ? t("invoice.page.dueLine", { due: paperDate(paper.due, { year: false }) })
                    : null,
                opened
                  ? t("invoice.page.opened", { at: when(opened.at) })
                  : t("invoice.page.notOpened"),
                naira ? t("invoice.page.naira", { naira }) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            >
              {view.state === "paying" ? (
                <p className="flex items-center gap-2 text-body-sm text-on-ink/80">
                  <LiveDot />
                  {t("invoice.page.paying")}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button variant="onInk" onClick={() => setSheet("share")}>
                  <Share2 className="size-4" aria-hidden />
                  {t("invoice.page.share")}
                </Button>
                {canRemind ? (
                  <Button
                    variant="onInkGhost"
                    busy={busy === "remind"}
                    disabled={busy !== null || v.remindToday}
                    onClick={() => void remind()}
                  >
                    <BellRing className="size-4" aria-hidden />
                    {v.remindToday ? t("invoice.page.remindedToday") : t("invoice.page.remind")}
                  </Button>
                ) : null}
                <Menu label={t("invoice.page.more")}>
                  {(close) => (
                    <>
                      <MenuLink href={`/api/i/${v.id}/pdf`} onClick={close}>
                        <FileDown className="size-4" aria-hidden />
                        {t("invoice.page.pdf")}
                      </MenuLink>
                      <MenuButton
                        onClick={() => {
                          close()
                          void copy(true)
                        }}
                      >
                        <PencilLine className="size-4" aria-hidden />
                        {t("invoice.page.correct")}
                      </MenuButton>
                      <MenuButton
                        onClick={() => {
                          close()
                          void copy(false)
                        }}
                      >
                        <Copy className="size-4" aria-hidden />
                        {t("invoice.page.duplicate")}
                      </MenuButton>
                      {canRemind && v.nextReminder ? (
                        <MenuButton
                          onClick={() => {
                            close()
                            void remind(true)
                          }}
                        >
                          <FlaskConical className="size-4" aria-hidden />
                          {t("invoice.page.testReminder")}
                        </MenuButton>
                      ) : null}
                      <div className="mx-2 my-1 h-px bg-rule" />
                      <MenuButton
                        danger
                        onClick={() => {
                          close()
                          setNote(null)
                          setSheet("cancel")
                        }}
                      >
                        <Ban className="size-4" aria-hidden />
                        {t("invoice.page.cancel")}
                      </MenuButton>
                    </>
                  )}
                </Menu>
              </div>
            </InkCard>
          ) : view.state === "paid" && view.paid ? (
            <InkCard
              label={
                // the address keeps its own case inside the capitals label (one format on the page)
                <>
                  {t("invoice.page.paidByLead")}{" "}
                  <span className="normal-case">{shortAddress(view.paid.payer)}</span>
                </>
              }
              chip={t("invoice.page.inAccount")}
              money={usd(view.amount)}
              line={
                <>
                  {when(view.paid.at)}
                  {view.paid.tx ? (
                    <>
                      {" · "}
                      <a
                        href={`${AEVUM_EXPLORER_URL}/tx/${view.paid.tx}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 underline underline-offset-3"
                      >
                        {t("i.paid.aevum")}
                        <ArrowUpRight className="size-3.5" aria-hidden />
                      </a>
                    </>
                  ) : null}
                </>
              }
            >
              <div className="my-1 h-px bg-on-ink/15" />
              <p className="text-body-sm text-on-ink/80">{t("invoice.page.spend")}</p>
              <div className="flex flex-wrap gap-2">
                <ButtonLink href={href("/pay")} variant="onInk">
                  <Zap className="size-4" aria-hidden />
                  {t("invoice.page.payBill")}
                </ButtonLink>
                <ButtonLink href={href("/card")} variant="onInk">
                  <CreditCard className="size-4" aria-hidden />
                  {t("invoice.page.card")}
                </ButtonLink>
                <Button
                  variant="onInkGhost"
                  onClick={() => {
                    setNote(null)
                    setSheet("back")
                  }}
                >
                  <Undo2 className="size-4" aria-hidden />
                  {t("invoice.page.giveBack")}
                </Button>
              </div>
            </InkCard>
          ) : view.state === "refunded" ? (
            <InkCard
              label={
                <>
                  {t("invoice.page.refundedToLead")}{" "}
                  <span className="normal-case">
                    {view.paid ? shortAddress(view.paid.payer) : ""}
                  </span>
                </>
              }
              money={usd(view.amount)}
              line={
                view.refunded ? (
                  <a
                    href={`${AEVUM_EXPLORER_URL}/tx/${view.refunded.tx}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 underline underline-offset-3"
                  >
                    {when(view.refunded.at)} · {t("i.paid.aevum")}
                    <ArrowUpRight className="size-3.5" aria-hidden />
                  </a>
                ) : null
              }
            />
          ) : (
            <section className="flex flex-col gap-3 rounded-xl bg-wash p-6">
              <p className="flex items-center gap-2 font-semibold">
                <Ban className="size-5" aria-hidden />
                {t("invoice.page.cancelledTitle")}
              </p>
              {view.cancelled?.replacedBy ? (
                <Link
                  href={href(`/invoices/${view.cancelled.replacedBy.id}`)}
                  className="text-body-sm font-semibold underline underline-offset-4"
                >
                  {t("invoice.page.replacedBy", { number: view.cancelled.replacedBy.number ?? "" })}
                </Link>
              ) : (
                <p className="text-body-sm text-body">{t("invoice.page.cancelledBody")}</p>
              )}
              <div>
                <Button
                  variant="secondary"
                  busy={busy === "duplicate"}
                  onClick={() => void copy(false)}
                >
                  <Copy className="size-4" aria-hidden />
                  {t("invoice.page.duplicate")}
                </Button>
              </div>
            </section>
          )}

          {paper ? (
            <div className="flex flex-col gap-2">
              <p className="label px-1 text-mute">
                {t("invoice.page.sees", { client: client.split(/\s+/)[0] ?? client })}
              </p>
              <InvoicePaper
                paper={paper}
                state={state}
                paid={view.paid}
                className={cn(view.state === "cancelled" && "opacity-60")}
              />
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-4 lg:sticky lg:top-9">
          <Panel className="flex flex-col gap-4">
            <SectionTitle>{t("invoice.page.happened")}</SectionTitle>
            <ol className="flex flex-col">
              {v.timeline.map((e, i) => (
                <Step
                  key={`${e.kind}-${e.at}`}
                  ok={e.kind === "paid"}
                  muted={e.kind === "reminders-off"}
                  last={i === v.timeline.length - 1 && !live}
                  title={timelineTitle(e)}
                  line={
                    <>
                      <span className="digits">{when(e.at)}</span>
                      {e.values.tx ? (
                        <>
                          {" · "}
                          <a
                            href={`${AEVUM_EXPLORER_URL}/tx/${e.values.tx}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 hover:underline"
                          >
                            {t("invoice.page.onAevum")}
                            <ArrowUpRight className="size-3" aria-hidden />
                          </a>
                        </>
                      ) : null}
                    </>
                  }
                />
              ))}
              {/* steps run by date: a passed due date comes before the next reminder, marked as passed */}
              {live && paper && view.state === "overdue" ? (
                <Step
                  warn
                  title={t("invoice.page.due")}
                  line={
                    paper.due
                      ? t(view.daysOverdue === 1 ? "i.due.overdueOne" : "i.due.overdue", {
                          due: paperDate(paper.due, { year: false }),
                          n: view.daysOverdue,
                        })
                      : t("invoice.new.dueReceipt")
                  }
                />
              ) : null}
              {live && v.nextReminder ? (
                <Step
                  next
                  last={view.state === "overdue"}
                  title={t("invoice.page.nextReminder")}
                  line={
                    <>
                      {paperDate(lagosDay(v.nextReminder), { year: false })} · 09:00 ·{" "}
                      <button
                        type="button"
                        disabled={busy === "reminders"}
                        onClick={() => void reminders(false)}
                        className="font-semibold text-ink underline-offset-4 hover:underline"
                      >
                        {t("invoice.page.turnOff")}
                      </button>
                    </>
                  }
                />
              ) : null}
              {live && paper && view.state !== "overdue" ? (
                <Step
                  next
                  last
                  title={t("invoice.page.due")}
                  line={
                    paper.due ? paperDate(paper.due, { year: false }) : t("invoice.new.dueReceipt")
                  }
                />
              ) : null}
            </ol>
            {live ? (
              <>
                <div className="border-t border-rule" />
                {v.clientEmail && !v.clientStopped ? (
                  <Switch
                    id={`${uid}-rem`}
                    on={v.remindersOn}
                    disabled={busy === "reminders"}
                    onChange={(on) => void reminders(on)}
                    label={t("invoice.page.reminders")}
                    line={
                      v.remindersOn
                        ? v.nextReminder
                          ? t("invoice.page.remindersNext", {
                              date: paperDate(lagosDay(v.nextReminder), { year: false }),
                            })
                          : t("invoice.page.remindersDone")
                        : t("invoice.page.remindersOff")
                    }
                  />
                ) : (
                  <p className="text-body-sm text-mute">
                    {v.clientStopped ? t("invoice.page.clientStopped") : t("invoice.page.noEmail")}
                  </p>
                )}
              </>
            ) : null}
          </Panel>

          {live ? (
            <Panel className="flex flex-col gap-3">
              <SectionTitle>{t("invoice.page.link")}</SectionTitle>
              <div className="flex h-12 items-center gap-2 rounded-md border border-input bg-card pr-1.5 pl-4">
                <input
                  readOnly
                  value={url.replace(/^https?:\/\//, "")}
                  aria-label={t("link.copy")}
                  onFocus={(e) => e.currentTarget.select()}
                  // the whole link fits beside Copy on the narrowest phones
                  className="digits min-w-0 flex-1 bg-transparent text-[14px] outline-none max-[360px]:text-[12px]"
                />
                <CopyButton text={url} label={t("link.copy")} compact />
              </div>
              <p className="text-body-sm text-mute">
                {t("invoice.page.correctLine")}{" "}
                <button
                  type="button"
                  disabled={busy === "correct"}
                  onClick={() => void copy(true)}
                  className="font-semibold text-ink underline underline-offset-4"
                >
                  {t("invoice.page.correctLink")}
                </button>
                {t("invoice.page.correctEnd")}
              </p>
            </Panel>
          ) : null}
          {view.signature === "valid" ? (
            <p className="flex items-start gap-2 px-1 text-[13px] text-mute">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-delivered" aria-hidden />
              {t(
                view.state === "cancelled"
                  ? "invoice.page.checked.cancelled"
                  : view.state === "refunded"
                    ? "invoice.page.checked.refunded"
                    : view.state === "paid"
                      ? "invoice.page.checked.paid"
                      : "invoice.page.checked",
              )}
            </p>
          ) : null}
        </div>
      </div>

      <Sheet
        open={sheet === "share"}
        onClose={() => setSheet(null)}
        title={t("invoice.page.shareTitle", { number })}
      >
        {paper ? (
          <LinkShare
            url={url}
            title={t("invoice.made.shareTitle", { number })}
            text={t("invoice.made.shareText", {
              name: paper.from.business || paper.from.name,
              usd: usd(paper.total),
            })}
            money={usd(paper.total)}
            line={t("invoice.made.line", {
              number,
              client,
              due: paperDate(paper.due, { weekday: false, year: false }),
            })}
            file={`invoice-${number}.png`}
            pdf={{ href: `/api/i/${v.id}/pdf`, label: t("invoice.page.pdf") }}
          />
        ) : null}
      </Sheet>

      <Sheet
        open={sheet === "cancel"}
        onClose={() => setSheet(null)}
        locked={busy === "cancel"}
        title={t("invoice.page.cancelTitle", { number })}
      >
        <div className="flex flex-col gap-4">
          <p className="text-body-md text-pretty">{t("invoice.page.cancelBody", { client })}</p>
          {v.leaseBlocksCancel ? <ConditionLine id="invoice-being-paid" /> : null}
          {note && sheet === "cancel" ? <ConditionLine id={note.id} values={note.values} /> : null}
          <Button
            size="lg"
            busy={busy === "cancel"}
            disabled={v.leaseBlocksCancel || busy !== null}
            onClick={() => void cancel()}
          >
            <ScanFace className="size-5" aria-hidden />
            {t("invoice.page.cancelCta", { method })}
          </Button>
          <p className="text-center text-[12px] text-mute">{t("invoice.page.cancelLine")}</p>
        </div>
      </Sheet>

      <Sheet
        open={sheet === "back"}
        onClose={() => setSheet(null)}
        locked={busy === "back"}
        title={t("invoice.page.backTitle")}
      >
        <div className="flex flex-col gap-4">
          <p className="text-body-md text-pretty">
            {t("invoice.page.backBody", {
              usd: usd(view.amount),
              payer: view.paid ? shortAddress(view.paid.payer) : "",
            })}
          </p>
          {note && sheet === "back" ? <ConditionLine id={note.id} values={note.values} /> : null}
          <Button
            size="lg"
            busy={busy === "back"}
            disabled={busy !== null}
            onClick={() => void giveBack()}
          >
            <ScanFace className="size-5" aria-hidden />
            {t("invoice.page.backCta", { usd: usd(view.amount), method })}
          </Button>
          <p className="text-center text-[12px] text-mute">{t("invoice.page.backLine")}</p>
        </div>
      </Sheet>
    </div>
  )
}

/** "2026-12-21" for a reminder's time, in Lagos. */
const lagosDay = (iso: string) => new Date(Date.parse(iso) + 3_600_000).toISOString().slice(0, 10)

function timelineTitle(e: InvoiceSenderView["timeline"][number]): string {
  switch (e.kind) {
    case "signed":
      return t("invoice.timeline.signed")
    case "emailed":
      return t("invoice.timeline.emailed", { to: e.values.to ?? "" })
    case "opened":
      return t("invoice.timeline.opened")
    case "reminder":
      return t("invoice.timeline.reminder", { to: e.values.to ?? "" })
    case "paid":
      return t("invoice.timeline.paid", { usd: e.values.usd ?? "" })
    case "cancelled":
      return t("invoice.timeline.cancelled")
    case "replaced":
      return t("invoice.timeline.replaced")
    case "refunded":
      return t("invoice.timeline.refunded")
    case "reminders-off":
      return t("invoice.timeline.remindersOff")
  }
}

function InkCard({
  label,
  chip,
  money,
  line,
  children,
}: {
  label: ReactNode
  chip?: string
  money: string
  line: ReactNode
  children?: ReactNode
}) {
  return (
    // no overflow-hidden here: the ⋯ menu opens over the paper below; only the glow is clipped to the card
    <section className="relative flex flex-col gap-4 rounded-xl bg-ink p-6 text-on-ink sm:p-7">
      <span className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl" aria-hidden>
        <span className="glow" />
      </span>
      <div className="relative">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="label text-on-ink/60">{label}</p>
          {chip ? (
            <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-delivered px-3 text-[13px] font-semibold text-white">
              <Check className="size-3.5" aria-hidden />
              {chip}
            </span>
          ) : null}
        </div>
        <p className="amount mt-3 font-display text-money-xl">{money}</p>
        {line ? <p className="mt-2.5 text-body-sm text-on-ink/72">{line}</p> : null}
      </div>
      {children ? <div className="relative flex flex-col gap-3">{children}</div> : null}
    </section>
  )
}

function Step({
  title,
  line,
  ok = false,
  next = false,
  muted = false,
  last = false,
  warn = false,
}: {
  title: string
  line: ReactNode
  ok?: boolean
  next?: boolean
  muted?: boolean
  last?: boolean
  /** a date that has passed (an overdue invoice's due date) */
  warn?: boolean
}) {
  return (
    <li className="relative flex gap-3 pb-4 last:pb-0">
      {last ? null : (
        <span aria-hidden className="absolute top-7 bottom-0 left-[13px] w-px bg-rule" />
      )}
      <span
        aria-hidden
        className={cn(
          "relative grid size-7 shrink-0 place-items-center rounded-full",
          warn
            ? "bg-warning-surface text-warning"
            : next
              ? "border-[1.5px] border-dashed border-input bg-card"
              : ok
                ? "bg-delivered text-white"
                : muted
                  ? "bg-wash text-mute"
                  : "bg-ink text-on-ink",
        )}
      >
        {warn ? <ClockAlert className="size-3.5" /> : next ? null : <Check className="size-3.5" />}
      </span>
      <div className="min-w-0 pt-0.5">
        <p className={cn("text-[15px] font-semibold", (next || muted) && "text-mute")}>{title}</p>
        <p className="mt-0.5 text-[13px] text-mute">{line}</p>
      </div>
    </li>
  )
}

function Menu({ label, children }: { label: string; children: (close: () => void) => ReactNode }) {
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
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="grid size-11 place-items-center rounded-full border border-on-ink/25 text-on-ink hover:bg-white/10"
      >
        <Ellipsis className="size-5" aria-hidden />
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute top-[calc(100%+8px)] left-0 z-50 w-[268px] rounded-2xl border border-rule bg-card p-1.5 text-ink shadow-pop sm:right-0 sm:left-auto"
        >
          {children(() => setOpen(false))}
        </div>
      ) : null}
    </div>
  )
}

const menuRow =
  "flex h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] font-medium transition-colors hover:bg-paper"

function MenuButton({
  onClick,
  danger = false,
  children,
}: {
  onClick: () => void
  danger?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cn(menuRow, danger && "text-danger")}
    >
      {children}
    </button>
  )
}

function MenuLink({
  href,
  onClick,
  children,
}: {
  href: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <a role="menuitem" href={href} onClick={onClick} className={menuRow}>
      {children}
    </a>
  )
}
