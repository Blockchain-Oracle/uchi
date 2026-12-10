"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { InvoiceSenderView } from "@uchi/api"
import { INVOICE_DUE_CHIPS, INVOICE_LIMITS, INVOICE_TEST_PAST_DAYS } from "@uchi/config"
import { formatNaira, invoiceNumber, lagosDate, nairaAbout } from "@uchi/core"
import { t, tMaybe } from "@uchi/i18n"
import {
  ArrowLeft,
  Calendar,
  FileDown,
  Plus,
  ScanFace,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import { LinkShare } from "@/components/app/links/share"
import { useMe } from "@/components/app/providers"
import { Button } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { field } from "@/components/ui/field"
import { Panel, SectionTitle, Skeleton } from "@/components/ui/panel"
import { Sheet } from "@/components/ui/sheet"
import { Switch } from "@/components/ui/switch"
import { useHref } from "@/lib/app/base"
import { api, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { shortAddress, usd } from "@/lib/app/format"
import { useLinkUrl } from "@/lib/app/link-url"
import { signHash, useMethodName } from "@/lib/app/passkey"
import {
  draftOf,
  emptyForm,
  errorsOf,
  type FormState,
  formOfDraft,
  newLine,
  previewPaper,
  reminderDates,
  totalOf,
} from "./draft"
import { InvoicePaper, paperDate } from "./paper"

type Problem = { id: string; values: Record<string, string> } | null

/**
 * New invoice (DESIGN.md § Invoices): a focused page. The form's cards in order (from, to, lines, due, note and
 * reminders), beside a live preview of the paper and of the email the client gets; on phones Edit · Preview switches
 * between them. Drafts save as they're typed; Sign and send fixes the number and the paper with one Face ID, which
 * moves no money. A corrected copy starts from the old invoice and names it.
 */
export function NewInvoice({ draftId }: { draftId: string | null }) {
  const me = useMe().data
  const list = useQuery({
    queryKey: keys.invoices,
    queryFn: api.invoices,
    staleTime: 30_000,
    enabled: me?.signedIn === true,
  })
  const [loaded, setLoaded] = useState<InvoiceSenderView | null | "new">(draftId ? null : "new")
  useEffect(() => {
    if (!draftId) return
    void api
      .invoice(draftId)
      .then((v) => setLoaded(v.status === "draft" ? v : "new"))
      .catch(() => setLoaded("new"))
  }, [draftId])
  // a new invoice waits for the last one's sender details (a draft has its own)
  if (!me || loaded === null || (loaded === "new" && me.signedIn && list.isPending))
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  if (!me.signedIn) return null
  return (
    <Form
      address={me.address}
      displayName={me.displayName ?? ""}
      lastFrom={list.data?.lastFrom ?? null}
      saved={loaded === "new" ? null : loaded}
    />
  )
}

function Form({
  address,
  displayName,
  lastFrom,
  saved,
}: {
  address: string
  displayName: string
  lastFrom: { name: string; business: string; address: string } | null
  saved: InvoiceSenderView | null
}) {
  const qc = useQueryClient()
  const href = useHref()
  const router = useRouter()
  const method = useMethodName()
  const uid = useId()
  const [form, setForm] = useState<FormState>(() =>
    saved ? formOfDraft(saved.draft) : emptyForm(displayName, lastFrom),
  )
  const [id, setId] = useState<string | null>(saved?.id ?? null)
  const replaces = saved?.replaces ?? null
  const [view, setView] = useState<"edit" | "preview">("edit")
  const [tab, setTab] = useState<"invoice" | "email">("invoice")
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem>(null)
  const [serverErrors, setServerErrors] = useState<Map<string, string>>(new Map())
  const [made, setMade] = useState<InvoiceSenderView | null>(null)
  const [rate, setRate] = useState<{ scaled: bigint; decimals: number } | null>(null)
  useEffect(() => {
    void api
      .rate()
      .then((r) => setRate({ scaled: BigInt(r.scaled), decimals: r.decimals }))
      .catch(() => undefined)
  }, [])

  const errors = useMemo(() => {
    const e = errorsOf(form)
    for (const [k, v] of serverErrors) if (!e.has(k)) e.set(k, v)
    return e
  }, [form, serverErrors])
  const total = totalOf(form)
  // the next number, from the invoices already signed (DESIGN: "INVOICE 0008 · NUMBERED WHEN YOU SIGN")
  const list = useQuery({ queryKey: keys.invoices, queryFn: api.invoices, staleTime: 30_000 })
  const next = useMemo(() => {
    if (!list.data) return null
    const top = list.data.rows.reduce((m, r) => Math.max(m, r.number ? Number(r.number) : 0), 0)
    return invoiceNumber(top + 1)
  }, [list.data])
  const paper = useMemo(
    // a corrected copy takes the next number too (0005 replaces 0004): never "0000" on the preview
    () => previewPaper(form, address, next),
    [form, address, next, replaces],
  )
  const remind = reminderDates(form)
  const client = form.client.name.trim() || t("invoice.new.theClient")
  // "Remind Northwind…", or "Remind your client…" before a name is typed
  const clientFirst = form.client.name.trim()
    ? (form.client.name.trim().split(/\s+/)[0] ?? client)
    : client

  // drafts save a second after the last change, so nothing typed is lost
  const saving = useRef<Promise<string | null> | null>(null)
  const save = useCallback(async (): Promise<string | null> => {
    const r = await api
      .invoiceSave({
        ...(id ? { id } : {}),
        draft: draftOf(form),
        ...(replaces && !id ? { replacesId: replaces.id } : {}),
      })
      .catch(() => null)
    if (r?.kind === "saved") {
      if (!id) {
        setId(r.id)
        window.history.replaceState(null, "", `${href("/invoices/new")}?draft=${r.id}`)
      }
      return r.id
    }
    return id
  }, [form, id, replaces, href])
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    const timer = setTimeout(() => {
      saving.current = save()
    }, 1000)
    return () => clearTimeout(timer)
  }, [save])

  const set = (patch: (f: FormState) => FormState) => {
    setServerErrors(new Map())
    setForm(patch)
  }
  const err = (k: string) => (tried ? errors.get(k) : undefined)

  async function sign() {
    setTried(true)
    setProblem(null)
    if (errors.size) {
      setView("edit")
      const firstBad = document.querySelector<HTMLElement>("[aria-invalid='true']")
      firstBad?.focus()
      return
    }
    setBusy(true)
    await saving.current
    const saved = await save()
    if (!saved) return stop({ id: "system", values: {} })
    const prepared = await api.invoiceSignPrepare(saved).catch(() => null)
    if (!prepared) return stop({ id: "system", values: {} })
    if (prepared.kind === "invalid") {
      setServerErrors(new Map(prepared.errors.map((e) => [e.field, e.code])))
      return stop(null)
    }
    if (prepared.kind === "condition") return stop(prepared)
    const s = await signHash(prepared)
    if (!s.ok)
      return stop(
        s.reason === "cancelled"
          ? { id: "signature-cancelled", values: {} }
          : { id: "system", values: {} },
      )
    const out = await api.invoiceSignSubmit(saved, s.value).catch(() => null)
    if (out?.kind === "signed") {
      const v = await api.invoice(saved).catch(() => null)
      setBusy(false)
      void qc.invalidateQueries({ queryKey: keys.invoices })
      if (v) setMade(v)
      else router.push(href(`/invoices/${saved}`))
      return
    }
    if (out?.kind === "condition") return stop(out)
    stop({
      id: out?.kind === "refused" && out.reason === "signature" ? "signature-cancelled" : "system",
      values: {},
    })
  }
  function stop(p: Problem) {
    setBusy(false)
    setProblem(p)
  }

  const readBack = (
    <p className="rounded-lg bg-ink px-4 py-3.5 text-body-sm text-on-ink">
      {t("invoice.new.readBack", {
        client,
        usd: usd(total),
        due: paperDate(paper.due, { weekday: false, year: false }),
      })}{" "}
      <span className="digits text-[13px] text-on-ink/75">{shortAddress(address)}</span>{" "}
      {t("invoice.new.readBackEnd")}
      {replaces ? ` ${t("invoice.new.readBackReplaces", { number: replaces.number ?? "" })}` : null}
    </p>
  )
  const signBlock = (
    <div className="flex flex-col gap-3">
      {readBack}
      {problem ? <ConditionLine id={problem.id} values={problem.values} /> : null}
      {tried && errors.size ? (
        <ConditionLine
          id={errors.size === 1 ? "invoice-fix-one" : "invoice-fix"}
          values={{ n: String(errors.size) }}
          field
        />
      ) : null}
      <Button size="lg" className="w-full" busy={busy} disabled={busy} onClick={() => void sign()}>
        <ScanFace className="size-5" aria-hidden />
        {t("invoice.new.sign", { method })}
      </Button>
      <p className="text-center text-[12px] text-mute">
        {replaces
          ? t("invoice.new.signLineReplaces", { number: replaces.number ?? "" })
          : t("invoice.new.signLine")}
      </p>
    </div>
  )

  return (
    <div data-wide className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <div className="flex items-center gap-3">
        <Link
          href={href("/invoices")}
          aria-label={t("invoice.new.back")}
          className="grid size-11 shrink-0 place-items-center rounded-full bg-wash hover:bg-rule"
        >
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <div className="min-w-0">
          <h1 className="font-display text-page-title">
            {replaces
              ? t("invoice.new.titleCorrect")
              : saved?.draftedBy
                ? t("invoice.new.titleDraft")
                : t("invoice.new.title")}
          </h1>
          <p className="label mt-1.5 text-mute">
            {replaces
              ? t("invoice.new.replaces", { number: replaces.number ?? "" })
              : next
                ? t("invoice.new.numberedNext", { number: next })
                : t("invoice.new.numbered")}
          </p>
          {saved?.draftedBy ? (
            <p className="mt-2 flex items-start gap-2 text-[14px] text-ink-2">
              <Sparkles className="mt-0.5 size-4 shrink-0 text-mute" aria-hidden />
              {t("invoice.new.draftedBy", { app: saved.draftedBy, method })}
            </p>
          ) : null}
        </div>
      </div>

      <div
        role="tablist"
        aria-label={t("invoice.new.title")}
        className="flex w-fit gap-1 rounded-full bg-wash p-1 lg:hidden"
      >
        {(["edit", "preview"] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={view === v}
            onClick={() => setView(v)}
            className={cn(
              "h-9 rounded-full px-4 text-[14px] font-semibold",
              view === v ? "bg-card shadow-sm" : "text-mute",
            )}
          >
            {t(`invoice.new.view.${v}`)}
          </button>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start">
        <div
          className={cn("@container flex flex-col gap-4", view === "preview" && "max-lg:hidden")}
        >
          <Panel className="flex flex-col gap-4">
            <SectionTitle>{t("invoice.new.from")}</SectionTitle>
            <div className="grid gap-4 @[520px]:grid-cols-2">
              <Text
                id={`${uid}-fn`}
                label={t("invoice.new.fromName")}
                value={form.from.name}
                max={INVOICE_LIMITS.nameMax}
                error={err("from.name")}
                autoComplete="name"
                onChange={(v) => set((f) => ({ ...f, from: { ...f.from, name: v } }))}
              />
              <Text
                id={`${uid}-fb`}
                label={t("invoice.new.business")}
                optional
                value={form.from.business}
                max={INVOICE_LIMITS.nameMax}
                error={err("from.business")}
                autoComplete="organization"
                onChange={(v) => set((f) => ({ ...f, from: { ...f.from, business: v } }))}
              />
            </div>
            <Text
              id={`${uid}-fa`}
              label={t("invoice.new.address")}
              optional
              value={form.from.address}
              max={INVOICE_LIMITS.addressMax}
              error={err("from.address")}
              onChange={(v) => set((f) => ({ ...f, from: { ...f.from, address: v } }))}
            />
          </Panel>

          <Panel className="flex flex-col gap-4">
            <SectionTitle>{t("invoice.new.to")}</SectionTitle>
            <Text
              id={`${uid}-cn`}
              label={t("invoice.new.client")}
              value={form.client.name}
              max={INVOICE_LIMITS.nameMax}
              error={err("client.name")}
              onChange={(v) => set((f) => ({ ...f, client: { ...f.client, name: v } }))}
            />
            <Text
              id={`${uid}-ce`}
              label={t("invoice.new.clientEmail")}
              optional
              type="email"
              value={form.client.email}
              max={254}
              error={err("client.email")}
              hint={t("invoice.new.clientEmailHint")}
              onChange={(v) => set((f) => ({ ...f, client: { ...f.client, email: v } }))}
            />
            <Text
              id={`${uid}-ca`}
              label={t("invoice.new.clientAddress")}
              optional
              value={form.client.address}
              max={INVOICE_LIMITS.addressMax}
              error={err("client.address")}
              onChange={(v) => set((f) => ({ ...f, client: { ...f.client, address: v } }))}
            />
          </Panel>

          <Panel className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3">
              <SectionTitle>{t("invoice.new.lines")}</SectionTitle>
              <span className="label text-mute">
                {t("invoice.new.linesCount", {
                  n: form.lines.length,
                  max: INVOICE_LIMITS.maxLines,
                })}
              </span>
            </div>
            <ul className="flex flex-col gap-3">
              {form.lines.map((l, i) => (
                <li
                  key={l.key}
                  className="grid grid-cols-[64px_minmax(0,1fr)_44px] gap-2 @[560px]:grid-cols-[minmax(0,1fr)_64px_120px_44px]"
                >
                  <input
                    aria-label={t("invoice.new.description")}
                    placeholder={t("invoice.new.descriptionHint")}
                    value={l.description}
                    maxLength={INVOICE_LIMITS.descriptionMax}
                    aria-invalid={Boolean(err(`lines.${i}.description`))}
                    onChange={(e) =>
                      set((f) => ({
                        ...f,
                        lines: f.lines.map((x) =>
                          x.key === l.key ? { ...x, description: e.target.value } : x,
                        ),
                      }))
                    }
                    className={cn(
                      field,
                      "col-span-3 h-12 min-w-0 @[560px]:col-span-1",
                      err(`lines.${i}.description`) && "border-danger",
                    )}
                  />
                  <input
                    aria-label={t("invoice.new.qty")}
                    inputMode="numeric"
                    value={l.quantity}
                    aria-invalid={Boolean(err(`lines.${i}.quantity`))}
                    onChange={(e) =>
                      set((f) => ({
                        ...f,
                        lines: f.lines.map((x) =>
                          x.key === l.key
                            ? { ...x, quantity: e.target.value.replace(/\D/g, "").slice(0, 3) }
                            : x,
                        ),
                      }))
                    }
                    className={cn(
                      field,
                      "h-12 px-2 text-center",
                      err(`lines.${i}.quantity`) && "border-danger",
                    )}
                  />
                  <label
                    className={cn(
                      field,
                      "flex h-12 items-center gap-1 px-3 focus-within:border-ink focus-within:ring-3 focus-within:ring-ink/15",
                      err(`lines.${i}.unitPrice`) && "border-danger",
                    )}
                  >
                    <span className="text-mute">$</span>
                    <input
                      aria-label={t("invoice.new.price")}
                      inputMode="decimal"
                      placeholder="0.00"
                      value={l.price}
                      aria-invalid={Boolean(err(`lines.${i}.unitPrice`))}
                      onChange={(e) =>
                        set((f) => ({
                          ...f,
                          lines: f.lines.map((x) =>
                            x.key === l.key
                              ? { ...x, price: e.target.value.replace(/[^\d.]/g, "").slice(0, 9) }
                              : x,
                          ),
                        }))
                      }
                      className="amount h-full w-full min-w-0 bg-transparent text-right outline-none"
                    />
                  </label>
                  <button
                    type="button"
                    aria-label={t("invoice.new.removeLine")}
                    disabled={form.lines.length === 1}
                    onClick={() =>
                      set((f) => ({ ...f, lines: f.lines.filter((x) => x.key !== l.key) }))
                    }
                    className="grid size-11 place-items-center self-center rounded-full text-mute hover:bg-wash disabled:opacity-30"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
            {tried && errors.get("lines") ? (
              <ConditionLine id={errors.get("lines") ?? ""} field />
            ) : null}
            {tried && errors.get("total") ? (
              <ConditionLine id="invoice-amount-range" field />
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button
                variant="quiet"
                size="sm"
                disabled={form.lines.length >= INVOICE_LIMITS.maxLines}
                onClick={() => set((f) => ({ ...f, lines: [...f.lines, newLine()] }))}
              >
                <Plus className="size-4" aria-hidden />
                {t("invoice.new.addLine")}
              </Button>
              <span className="flex items-baseline gap-2.5">
                <span className="text-body-sm text-mute">{t("invoice.paper.total")}</span>
                <span className="amount font-display text-[26px] leading-none font-semibold tracking-[-0.045em]">
                  {usd(total)}
                </span>
              </span>
            </div>
            {rate && total > 0n ? (
              <p className="-mt-2 text-right text-[12px] text-mute">
                {t("invoice.new.naira", { naira: formatNaira(nairaAbout(total, rate)) })}
              </p>
            ) : null}
          </Panel>

          <Panel className="flex flex-col gap-4">
            <SectionTitle>{t("invoice.new.due")}</SectionTitle>
            <div className="flex flex-wrap gap-2">
              {INVOICE_DUE_CHIPS.map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={form.due.kind === k}
                  onClick={() =>
                    set((f) => ({
                      ...f,
                      due: {
                        kind: k,
                        date: k === "date" ? f.due.date || addDays(lagosDate(Date.now()), 21) : "",
                      },
                    }))
                  }
                  className={cn(
                    "inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-[14px] font-semibold",
                    form.due.kind === k ? "bg-ink text-on-ink" : "bg-wash hover:bg-rule",
                  )}
                >
                  {k === "date" ? <Calendar className="size-4" aria-hidden /> : null}
                  {t(`invoice.new.dueChip.${k}`)}
                </button>
              ))}
            </div>
            {form.due.kind === "date" ? (
              <input
                type="date"
                aria-label={t("invoice.new.dueDate")}
                value={form.due.date}
                min={lagosDate(Date.now() - INVOICE_TEST_PAST_DAYS * 86_400_000)}
                aria-invalid={Boolean(err("due"))}
                onChange={(e) =>
                  set((f) => ({ ...f, due: { kind: "date", date: e.target.value } }))
                }
                className={cn(field, "h-12 w-fit", err("due") && "border-danger")}
              />
            ) : null}
            {err("due") ? <ConditionLine id="invoice-due-date" field /> : null}
            {INVOICE_TEST_PAST_DAYS > 0 && form.due.kind === "date" ? (
              <p className="text-body-sm text-mute">{t("invoice.new.testPast")}</p>
            ) : null}
            <p className="text-body-sm">
              {form.due.kind === "receipt"
                ? t("invoice.new.dueReceipt")
                : t("invoice.new.dueOn", { due: paperDate(paper.due) })}
            </p>
          </Panel>

          <Panel className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <label htmlFor={`${uid}-note`} className="text-[14px] font-semibold">
                  {t("invoice.new.note")}{" "}
                  <span className="font-normal text-mute">{t("invoice.new.optional")}</span>
                </label>
                <span className="digits text-[12px] text-mute">
                  {form.note.length}/{INVOICE_LIMITS.noteMax}
                </span>
              </div>
              <textarea
                id={`${uid}-note`}
                rows={3}
                maxLength={INVOICE_LIMITS.noteMax}
                value={form.note}
                placeholder={t("invoice.new.noteHint")}
                onChange={(e) => set((f) => ({ ...f, note: e.target.value }))}
                className={cn(field, "h-auto min-h-[88px] resize-y py-3")}
              />
            </div>
            <div className="border-t border-rule" />
            <Switch
              id={`${uid}-rem`}
              on={form.reminders && Boolean(form.client.email.trim())}
              disabled={!form.client.email.trim()}
              onChange={(on) => set((f) => ({ ...f, reminders: on }))}
              label={t("invoice.new.reminders", { first: clientFirst })}
              line={
                !form.client.email.trim()
                  ? t("invoice.new.remindersNoEmail")
                  : remind.length
                    ? t("invoice.new.remindersOn", { dates: dateList(remind) })
                    : t("invoice.new.remindersNone")
              }
            />
          </Panel>

          <Panel className="lg:hidden">{signBlock}</Panel>
        </div>

        <aside
          className={cn(
            "flex flex-col gap-3 lg:sticky lg:top-9",
            view === "edit" && "max-lg:hidden",
          )}
        >
          <div className="flex items-center justify-between gap-3 px-1">
            <span className="label text-mute">{t("invoice.new.sees", { first: clientFirst })}</span>
            <div
              role="tablist"
              aria-label={t("invoice.new.sees", { first: clientFirst })}
              className="flex gap-1 rounded-full bg-wash p-1"
            >
              {(["invoice", "email"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={tab === v}
                  onClick={() => setTab(v)}
                  className={cn(
                    "h-8 rounded-full px-3 text-[13px] font-semibold",
                    tab === v ? "bg-card shadow-sm" : "text-mute",
                  )}
                >
                  {t(`invoice.new.tab.${v}`)}
                </button>
              ))}
            </div>
          </div>
          {tab === "invoice" ? (
            <InvoicePaper paper={paper} state="draft" compact />
          ) : (
            <EmailPreview form={form} total={total} due={paper.due} />
          )}
          <div>{signBlock}</div>
        </aside>
      </div>

      <Made
        made={made}
        onClose={() => {
          if (made) router.push(href(`/invoices/${made.id}`))
        }}
      />
    </div>
  )
}

function addDays(ymd: string, n: number) {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
}

/** "Mon 21 Dec, Thu 24 Dec and Sun 27 Dec" */
function dateList(times: number[]): string {
  const words = times.map((ms) => paperDate(lagosDate(ms), { year: false }))
  if (words.length <= 1) return words.join("")
  return t("invoice.new.and", { list: words.slice(0, -1).join(", "), last: words.at(-1) ?? "" })
}

function Text({
  id,
  label,
  value,
  onChange,
  max,
  error,
  hint,
  optional = false,
  type = "text",
  autoComplete,
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  max: number
  error?: string | undefined
  hint?: string
  optional?: boolean
  type?: "text" | "email"
  autoComplete?: string
}) {
  const words = error
    ? (tMaybe(`invoice.field.${error}`) ?? tMaybe(`condition.${error}`) ?? error)
    : null
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-[14px] font-semibold">
        {label}{" "}
        {optional ? (
          <span className="font-normal text-mute">{t("invoice.new.optional")}</span>
        ) : null}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        maxLength={max}
        autoComplete={autoComplete}
        inputMode={type === "email" ? "email" : undefined}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={cn(field, "h-12 min-w-0", error && "border-danger")}
      />
      {words ? (
        <p id={`${id}-e`} role="alert" className="text-body-sm text-danger">
          {words}
        </p>
      ) : hint ? (
        <p id={`${id}-h`} className="text-[12px] text-mute">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

/** The email the client gets, as it will read (the Email tab beside the paper). */
function EmailPreview({ form, total, due }: { form: FormState; total: bigint; due: string }) {
  const name = form.from.business.trim() || form.from.name.trim() || t("invoice.new.you")
  const first = form.from.name.trim().split(/\s+/)[0] || name
  return (
    <section className="overflow-hidden rounded-[30px] border border-rule bg-paper">
      <div className="border-b border-rule bg-card px-5 py-3.5 text-body-sm">
        <p>
          <span className="text-mute">{t("invoice.email.from")}</span>{" "}
          <span className="font-semibold">{t("email.invoice.from", { name })}</span>
        </p>
        <p className="mt-0.5">
          <span className="text-mute">{t("invoice.email.to")}</span>{" "}
          {form.client.email.trim() || t("invoice.email.noEmail")}
        </p>
        <p className="mt-0.5 font-semibold">
          {t("email.invoice.sent.subject", { number: "0000", name, usd: usd(total) })}
        </p>
      </div>
      <div className="p-4">
        <div className="rounded-[24px] border border-rule bg-card p-5">
          <p className="font-display text-[22px] leading-tight font-semibold tracking-[-0.03em]">
            {t("email.invoice.sent.title", { name })}
          </p>
          <p className="amount mt-3 font-display text-[36px] leading-none font-semibold tracking-[-0.05em]">
            {usd(total)}
          </p>
          <p className="mt-3 text-body-sm text-body">
            {form.due.kind === "receipt"
              ? t("email.invoice.dueReceipt")
              : t("email.invoice.dueOn", { due: paperDate(due, { weekday: false }) })}
          </p>
          {form.note.trim() ? (
            <p className="mt-2 text-body-sm text-body">{form.note.trim()}</p>
          ) : null}
          <p className="mt-2 text-body-sm text-body">{t("email.invoice.checked", { first })}</p>
          <span className="mt-4 inline-flex h-11 items-center rounded-full bg-ink px-5 text-[15px] font-semibold text-on-ink">
            {t("email.invoice.cta")}
          </span>
        </div>
        <p className="mt-3 px-1 text-[12px] text-mute">{t("invoice.email.foot")}</p>
      </div>
    </section>
  )
}

/** Sent: the signed line, the link with its QR and the share tiles, the PDF, and who was emailed. */
function Made({ made, onClose }: { made: InvoiceSenderView | null; onClose: () => void }) {
  const url = useLinkUrl(made?.id ?? "", "i")
  const paper = made?.view?.paper
  const remind = made?.nextReminder
  return (
    <Sheet open={made !== null} onClose={onClose} title={t("invoice.made.title")}>
      {made && paper ? (
        <div className="flex flex-col gap-4">
          <p className="flex items-center gap-2 text-body-sm font-semibold text-delivered">
            <ShieldCheck className="size-4" aria-hidden />
            {t("invoice.made.signed", { number: paper.number ?? "" })}
          </p>
          <LinkShare
            url={url}
            title={t("invoice.made.shareTitle", { number: paper.number ?? "" })}
            text={t("invoice.made.shareText", {
              name: paper.from.business || paper.from.name,
              usd: usd(paper.total),
            })}
            money={usd(paper.total)}
            line={t("invoice.made.line", {
              number: paper.number ?? "",
              client: paper.to.name,
              due: paperDate(paper.due, { weekday: false, year: false }),
            })}
            file={`invoice-${paper.number}.png`}
          />
          <a
            href={`/api/i/${made.id}/pdf`}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-wash text-[15px] font-semibold hover:bg-rule"
          >
            <FileDown className="size-4" aria-hidden />
            {t("invoice.made.pdf")}
          </a>
          <p className="text-center text-[12px] text-mute">
            {made.clientEmail
              ? remind
                ? t("invoice.made.emailedRemind", { email: mask(made.clientEmail) })
                : t("invoice.made.emailed", { email: mask(made.clientEmail) })
              : t("invoice.made.noEmail")}
          </p>
          <Button variant="secondary" className="w-full" onClick={onClose}>
            {t("invoice.made.open")}
          </Button>
        </div>
      ) : null}
    </Sheet>
  )
}

const mask = (e: string) => {
  const [u, d] = e.split("@")
  return u && d ? `${u[0]}•••@${d}` : e
}
