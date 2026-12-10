"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { AgentAllowanceView, AgentRefusalView } from "@uchi/api"
import { AEVUM_EXPLORER_URL } from "@uchi/config"
import { t } from "@uchi/i18n"
import { ArrowLeft, ArrowUpRight, BadgeCheck, ShieldAlert } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { PurchaseRow } from "@/components/app/card/purchase-row"
import { CardFace } from "@/components/app/card-teaser"
import { AppMark } from "@/components/app/connect/connect-page"
import { PaymentRow } from "@/components/app/payment-row"
import { useMe } from "@/components/app/providers"
import { billerName } from "@/components/ui/biller"
import { Button, ButtonLink } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { Label, Panel, SectionHead, Skeleton } from "@/components/ui/panel"
import { Sheet } from "@/components/ui/sheet"
import {
  allowanceSentence,
  listOf,
  refusalWords,
  signAllowance,
  termsOf,
} from "@/lib/app/allowance"
import { useHref } from "@/lib/app/base"
import { faceState, kindShort, shortDate } from "@/lib/app/card"
import { api, keys } from "@/lib/app/client"
import { shortAddress, usd } from "@/lib/app/format"
import { useMethodName } from "@/lib/app/passkey"

const tx = (hash: string) => `${AEVUM_EXPLORER_URL}/tx/${hash}`

/**
 * An AI app's page (`/autopay/<id>`, flows/allowance.md): what its allowance lets it pay and what's left, Change, Stop
 * and Disconnect (Face ID: the owner's own `revoke`), its card, what it paid and bought, every refusal with its
 * failed attempt on Aevum, and the allowances before this one.
 */
export function AllowancePage({ grantId }: { grantId: string }) {
  const me = useMe().data
  const href = useHref()
  const router = useRouter()
  const qc = useQueryClient()
  const method = useMethodName()
  const member = me?.signedIn === true
  const q = useQuery({
    queryKey: keys.allowance(grantId),
    queryFn: () => api.allowance(grantId),
    enabled: member,
    retry: false,
    refetchInterval: (query) => {
      const s = query.state.data?.grant.allowance?.state
      return s === "stopping" || s === "signing" ? 2_000 : 15_000
    },
  })
  const [sheet, setSheet] = useState<null | "stop" | "disconnect">(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ id?: string; text?: string } | null>(null)

  if (me && !member)
    return <Panel className="mt-6 text-center text-body-md">{t("settings.signedOut")}</Panel>
  if (q.isError)
    return <Panel className="mt-6 text-center text-body-md">{t("allowance.missing")}</Panel>
  if (!q.data) return <Skeleton className="h-72 w-full rounded-xl" />

  const { grant: g, history, card, payments, purchases, refusals } = q.data
  const a = g.allowance
  const live = a?.state === "active"
  // the allowance at the top is never also listed as an earlier one
  const earlier = history.filter((h) => h.id !== a?.id)
  const ended = !!g.revokedAt
  // never allowed to pay and nothing happened yet (read only): no empty sections that can't fill
  const quiet =
    !a &&
    earlier.length === 0 &&
    refusals.length === 0 &&
    payments.length === 0 &&
    purchases.length === 0

  async function stop(disconnect: boolean) {
    setBusy(true)
    setNote(null)
    const prepared = await api.allowanceStop(grantId, disconnect).catch(() => null)
    if (prepared?.kind === "disconnected") {
      setBusy(false)
      setSheet(null)
      await qc.invalidateQueries({ queryKey: keys.allowances })
      router.push(href("/autopay"))
      return
    }
    if (!prepared || prepared.kind === "nothing-live") {
      setBusy(false)
      setNote({ text: t("allowance.failed") })
      return
    }
    const out = await signAllowance(prepared, { disconnect })
    setBusy(false)
    if (out.kind === "allowed") {
      setSheet(null)
      await qc.invalidateQueries({ queryKey: keys.allowance(grantId) })
      await qc.invalidateQueries({ queryKey: keys.allowances })
      return
    }
    setNote(
      out.kind === "cancelled"
        ? { text: t("allowance.cancelled") }
        : out.kind === "condition"
          ? { id: out.id }
          : { text: t("allowance.failed") },
    )
  }

  return (
    <div className="flex w-full flex-col gap-6">
      <header className="flex flex-col gap-4">
        <Link
          href={href("/autopay")}
          className="inline-flex w-fit items-center gap-1.5 text-body-sm font-semibold text-mute hover:text-ink"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {t("allowance.back")}
        </Link>
        <div className="flex items-start gap-4">
          <AppMark app={g} />
          <div className="min-w-0">
            <h1 className="font-display text-page-title">{g.appName}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-mute">
              <span className="inline-flex items-center gap-1.5">
                {g.verified ? (
                  <BadgeCheck className="size-4 text-delivered" aria-hidden />
                ) : (
                  <ShieldAlert className="size-4" aria-hidden />
                )}
                {g.verified
                  ? t("connect.checked", { label: g.label })
                  : t("connect.unchecked", { label: g.label })}
              </span>
              <span>{t("allowance.connected", { date: shortDate(g.createdAt) })}</span>
              <span>
                {g.lastUsedAt
                  ? t("autopay.ai.lastUsed", { date: shortDate(g.lastUsedAt) })
                  : t("autopay.ai.never")}
              </span>
            </p>
          </div>
        </div>
      </header>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-start">
        <div className="flex flex-col gap-6">
          <Live
            a={a}
            appName={g.appName}
            ended={ended}
            grantId={grantId}
            onStop={() => setSheet("stop")}
          />
          {card ? (
            <Panel className="flex flex-col gap-4">
              <SectionHead title={t("allowance.card")} />
              {/* the words sit beside the face, or under it when the panel is too narrow for both */}
              <div className="flex flex-wrap items-center gap-4">
                {/* the face fills its box: the box sets its width */}
                <div className="w-36 shrink-0 sm:w-40">
                  <CardFace name={card.name} last4={card.last4} state={faceState(card)} />
                </div>
                <p className="min-w-[12rem] flex-1 text-body-md text-pretty">
                  {card.state === "stopped" || card.state === "ended"
                    ? t("allowance.card.over")
                    : t("allowance.card.line", { kinds: listOf(card.shopKinds.map(kindShort)) })}
                </p>
              </div>
            </Panel>
          ) : null}
          {quiet ? null : <Refusals refusals={refusals} appName={g.appName} />}
        </div>

        <div className="flex flex-col gap-6">
          {quiet ? null : (
            <section className="flex flex-col gap-2">
              <SectionHead title={t("allowance.paid", { app: g.appName })} />
              {payments.length === 0 ? (
                <Panel className="text-body-md text-mute">{t("allowance.paid.empty")}</Panel>
              ) : (
                <ul className="overflow-hidden rounded-xl border border-rule bg-card">
                  {payments.map((p) => (
                    // #13: this column is narrow even at 1200: the row keeps its phone layout so the bill keeps its name
                    <PaymentRow key={p.id} p={p} compact />
                  ))}
                </ul>
              )}
            </section>
          )}
          {purchases.length > 0 ? (
            <section className="flex flex-col gap-2">
              <SectionHead title={t("allowance.bought")} />
              <ul className="overflow-hidden rounded-xl border border-rule bg-card">
                {purchases.map((p) => (
                  <PurchaseRow key={p.id} p={p} card={false} />
                ))}
              </ul>
            </section>
          ) : null}
          {earlier.length > 0 ? <History history={earlier} appName={g.appName} /> : null}
          <Panel className="flex flex-col gap-3">
            <Label>{t("allowance.key")}</Label>
            <a
              href={`${AEVUM_EXPLORER_URL}/address/${g.agentKey}`}
              target="_blank"
              rel="noopener"
              className="inline-flex w-fit items-center gap-1 font-mono text-[14px] underline-offset-4 hover:underline"
            >
              {shortAddress(g.agentKey)}
              <ArrowUpRight className="size-4" aria-hidden />
            </a>
            {live ? (
              <p className="text-body-sm text-mute text-pretty">
                {t("connect.stopNote", { app: g.appName })}
              </p>
            ) : null}
            {!ended ? (
              <Button variant="secondary" className="w-fit" onClick={() => setSheet("disconnect")}>
                {t("allowance.disconnect")}
              </Button>
            ) : null}
          </Panel>
        </div>
      </div>

      <Sheet
        open={sheet !== null}
        onClose={() => {
          setSheet(null)
          setNote(null)
        }}
        title={
          sheet === "disconnect"
            ? t("allowance.disconnect.title", { app: g.appName })
            : t("allowance.stop.title", { app: g.appName })
        }
        locked={busy}
      >
        <div className="flex flex-col gap-5 px-5 pt-4 pb-6 lg:px-6">
          {a && live ? (
            <p className="rounded-xl bg-paper p-4 font-display text-[18px] leading-snug font-semibold text-balance">
              {allowanceSentence(g.appName, termsOf(a))}
            </p>
          ) : null}
          <p className="text-body-md text-pretty">
            {sheet === "disconnect" ? t("allowance.disconnect.body") : t("allowance.stop.body")}
          </p>
          {note?.id ? <ConditionLine id={note.id} /> : null}
          {note?.text ? <p className="text-body-sm text-mute">{note.text}</p> : null}
          <Button
            size="lg"
            busy={busy}
            disabled={busy}
            onClick={() => stop(sheet === "disconnect")}
          >
            {busy
              ? t("allowance.stopping")
              : sheet === "disconnect"
                ? live
                  ? t("allowance.disconnect.confirm", { method })
                  : t("allowance.disconnect.now")
                : t("allowance.stop.confirm", { method })}
          </Button>
          <Button
            variant="plain"
            size="sm"
            className="self-center"
            onClick={() => setSheet(null)}
            disabled={busy}
          >
            {t("allowance.keep")}
          </Button>
        </div>
      </Sheet>
    </div>
  )
}

function Live({
  a,
  appName,
  ended,
  grantId,
  onStop,
}: {
  a: AgentAllowanceView | null
  appName: string
  ended: boolean
  grantId: string
  onStop: () => void
}) {
  const href = useHref()
  if (!a || a.state === "failed" || a.state === "replaced" || (a.state === "stopped" && ended)) {
    return (
      <section className="flex flex-col gap-4 rounded-xl border border-rule bg-card p-6 sm:p-7">
        <p className="font-display text-[22px] leading-snug font-semibold text-balance">
          {a?.state === "stopped" ? stoppedLine(a) : t("condition.no-allowance", { app: appName })}
        </p>
        {!ended ? (
          <ButtonLink href={href(`/connect?grant=${grantId}`)} className="w-fit">
            {t("allowance.allow", { app: appName })}
          </ButtonLink>
        ) : null}
      </section>
    )
  }
  const live = a.state === "active"
  const cap = BigInt(a.cap)
  const spent = BigInt(a.spent ?? "0")
  const pct = cap > 0n ? Math.min(100, Number((spent * 100n) / cap)) : 0
  return (
    <section className="flex flex-col gap-5 rounded-xl bg-ink p-6 text-on-ink sm:p-7">
      <div className="flex items-center justify-between gap-3">
        {/* a stopped allowance's line already says so: the label names what it is instead */}
        <Label className="text-on-ink/60">
          {live || a.state === "stopping"
            ? t(`allowance.state.${a.state}`)
            : t("allowance.label.was")}
        </Label>
        {(live ? a.approveTx : (a.revokeTx ?? a.approveTx)) ? (
          <a
            href={tx((live ? a.approveTx : (a.revokeTx ?? a.approveTx)) as string)}
            target="_blank"
            rel="noopener"
            className="inline-flex items-center gap-1 text-body-sm font-semibold text-on-ink/80 underline-offset-4 hover:underline"
          >
            {t("allowance.onAevum")}
            <ArrowUpRight className="size-4" aria-hidden />
          </a>
        ) : null}
      </div>
      <p className="font-display text-[22px] leading-snug font-semibold tracking-[-0.02em] text-balance sm:text-[24px]">
        {live ? allowanceSentence(appName, termsOf(a)) : stoppedLine(a)}
      </p>
      {!live && a.state === "stopped" ? (
        <div className="flex flex-col gap-1 text-body-sm text-on-ink/60">
          <p className="text-pretty">
            {t("allowance.before", { sentence: allowanceSentence(appName, termsOf(a)) })}
          </p>
          {a.spent !== null ? (
            <p className="font-medium text-on-ink/80">
              {t("allowance.spentWas", { spent: usd(a.spent), cap: usd(a.cap) })}
            </p>
          ) : null}
        </div>
      ) : null}
      {live ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-display text-[30px] font-semibold tracking-[-0.03em]">
              {usd(a.left ?? "0")}{" "}
              <span className="font-sans text-body-sm font-medium tracking-normal text-on-ink/70">
                {t("allowance.leftWord")}
              </span>
            </span>
            <span className="text-body-sm text-on-ink/70">
              {t("allowance.spent", { spent: usd(a.spent ?? "0"), cap: usd(a.cap) })}
            </span>
          </div>
          <div
            className="h-1.5 overflow-hidden rounded-full bg-on-ink/15"
            role="img"
            aria-label={t("allowance.spent", { spent: usd(a.spent ?? "0"), cap: usd(a.cap) })}
          >
            <span className="block h-full rounded-full bg-on-ink" style={{ width: `${pct}%` }} />
          </div>
          <p className="text-body-sm text-on-ink/70">
            {a.periodEndsAt ? t("allowance.resets", { date: shortDate(a.periodEndsAt) }) : null}
            {" · "}
            {t("card.ends", { date: shortDate(a.endsAt) })}
          </p>
        </div>
      ) : null}
      {live ? (
        <div className="flex flex-wrap gap-3">
          <ButtonLink href={href(`/connect?grant=${grantId}`)} variant="onInk">
            {t("allowance.change")}
          </ButtonLink>
          <button
            type="button"
            onClick={onStop}
            className="h-11 rounded-full px-5 text-[15px] font-semibold text-on-ink ring-1 ring-on-ink/30 hover:bg-on-ink/10"
          >
            {t("allowance.stop")}
          </button>
        </div>
      ) : a.state !== "stopping" && !ended ? (
        // stopped or past its end, still connected: allowing it again is one press away
        <ButtonLink href={href(`/connect?grant=${grantId}`)} variant="onInk" className="w-fit">
          {t("allowance.allow", { app: appName })}
        </ButtonLink>
      ) : null}
    </section>
  )
}

function stoppedLine(a: AgentAllowanceView): string {
  const date = shortDate(a.stoppedAt ?? a.endsAt)
  if (a.state === "stopping") return t("allowance.stopping")
  if (a.stoppedBy) return t(`allowance.stoppedBy.${a.stoppedBy}`, { date })
  return t("allowance.ended", { date })
}

function Refusals({ refusals, appName }: { refusals: AgentRefusalView[]; appName: string }) {
  return (
    <section className="flex flex-col gap-2">
      <SectionHead title={t("allowance.refused")} line={t("allowance.refused.line")} />
      {refusals.length === 0 ? (
        <Panel className="text-body-md text-mute">{t("allowance.refused.empty")}</Panel>
      ) : (
        <ul className="overflow-hidden rounded-xl border border-rule bg-card">
          {refusals.map((r) => (
            <li
              key={r.id}
              className="flex items-start gap-3 border-b border-rule px-4 py-3.5 last:border-b-0 sm:px-5"
            >
              <span className="mt-1.5 size-2 shrink-0 rounded-full bg-danger" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium text-pretty">
                  {refusalWords(r, appName)}
                </span>
                <span className="mt-0.5 block text-body-sm text-mute">
                  {shortDate(r.createdAt)}
                  {r.asked.shop ? ` · ${r.asked.shop}` : ""}
                  {r.asked.serviceId
                    ? ` · ${billerName(r.asked.serviceId)} •••• ${r.asked.numberLast4 ?? ""}`
                    : ""}
                  {r.asked.reason ? ` · “${r.asked.reason}”` : ""}
                  {r.txHash ? "" : ` · ${t("allowance.refused.offBudget")}`}
                </span>
              </span>
              {r.txHash ? (
                <a
                  href={tx(r.txHash)}
                  target="_blank"
                  rel="noopener"
                  className="inline-flex shrink-0 items-center gap-1 text-body-sm font-semibold underline-offset-4 hover:underline"
                >
                  {t("allowance.onAevum")}
                  <ArrowUpRight className="size-4" aria-hidden />
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function History({ history, appName }: { history: AgentAllowanceView[]; appName: string }) {
  return (
    <section className="flex flex-col gap-2">
      <SectionHead title={t("allowance.history")} />
      <ul className="overflow-hidden rounded-xl border border-rule bg-card">
        {history.map((h) => (
          <li
            key={h.id}
            className="flex flex-col gap-1 border-b border-rule px-4 py-3.5 last:border-b-0 sm:px-5"
          >
            <span className="text-[15px] text-pretty">
              {allowanceSentence(appName, termsOf(h))}
            </span>
            <span className="flex flex-wrap gap-x-3 text-body-sm text-mute">
              <span>{stoppedLine(h)}</span>
              {h.approveTx ? (
                <a
                  href={tx(h.approveTx)}
                  target="_blank"
                  rel="noopener"
                  className="underline-offset-4 hover:underline"
                >
                  {t("allowance.onAevum")} ↗
                </a>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
