"use client"
import { startAuthentication } from "@simplewebauthn/browser"
import type { OpsAsk } from "@uchi/api"
import {
  AEVUM_EXPLORER_URL,
  AEVUM_NATIVE_SYMBOL,
  OPS_ACTION_ROLE,
  type OpsRole,
} from "@uchi/config"
import { formatNaira, parseUsd } from "@uchi/core"
import { type MessageKey, t, tMaybe } from "@uchi/i18n"
import type {
  BillerHealth,
  GatewayHealth,
  opsBalances,
  opsCards,
  opsLog,
  opsLookup,
  opsNumbers,
  opsQueue,
  opsSwitches,
} from "@uchi/services"
import { ArrowUpRight, Check, CircleAlert, Search, TriangleAlert } from "lucide-react"
import { useRouter } from "next/navigation"
import { type ReactNode, useState } from "react"
import { BillerLogo, billerName } from "@/components/ui/biller"
import { Button } from "@/components/ui/button"
import { field } from "@/components/ui/field"
import { HealthPill } from "@/components/ui/health-pill"
import { PageTitle, Panel, SectionHead } from "@/components/ui/panel"
import { Sheet } from "@/components/ui/sheet"
import { StatusPill } from "@/components/ui/status-pill"
import { When } from "@/components/ui/when"
import { api } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { duration, shortAddress, usd } from "@/lib/app/format"
import { useMethodName } from "@/lib/app/passkey"

type Switches = Awaited<ReturnType<typeof opsSwitches>>
type Balances = Awaited<ReturnType<typeof opsBalances>>
type Queue = Awaited<ReturnType<typeof opsQueue>>
type QueueRow = Queue["late"][number]
type Cards = Awaited<ReturnType<typeof opsCards>>
type Numbers = Awaited<ReturnType<typeof opsNumbers>>
type Log = Awaited<ReturnType<typeof opsLog>>
type Found = Awaited<ReturnType<typeof opsLookup>>

// ------------------------------------------------------------------ one change: read-back, reason, passkey

type Change = { ask: OpsAsk; title: string; line: string; maxUsd?: string }
type Phase =
  | { kind: "form" }
  | { kind: "asking" }
  | { kind: "done"; text: string; tx?: string | null }
  | { kind: "refused"; reason: string }

function ChangeSheet({ change, onClose }: { change: Change | null; onClose: () => void }) {
  const router = useRouter()
  const method = useMethodName()
  const [reason, setReason] = useState("")
  const [amount, setAmount] = useState("")
  const [phase, setPhase] = useState<Phase>({ kind: "form" })
  const needsAmount = change?.ask.action === "refundDelivered"
  const units = needsAmount ? parseUsd(amount) : null
  const amountOk =
    !needsAmount || (units !== null && units > 0n && units <= BigInt(change?.maxUsd ?? "0"))
  const ready = reason.trim().length >= 3 && amountOk

  const close = () => {
    setReason("")
    setAmount("")
    setPhase({ kind: "form" })
    onClose()
  }

  async function confirm() {
    if (!change || !ready) return
    setPhase({ kind: "asking" })
    const ask: OpsAsk =
      change.ask.action === "refundDelivered" && units !== null
        ? { ...change.ask, usd: units.toString() }
        : change.ask
    try {
      const prepared = await api.opsPrepare(ask, reason.trim())
      if (prepared.kind === "refused") return setPhase({ kind: "refused", reason: prepared.reason })
      let response: unknown
      try {
        response = await startAuthentication({ optionsJSON: prepared.options as never })
      } catch {
        return setPhase({ kind: "refused", reason: "cancelled" })
      }
      const r = await api.opsAct(prepared.id, response)
      if (r.kind === "refused") return setPhase({ kind: "refused", reason: r.reason })
      setPhase(
        r.kind === "queued"
          ? { kind: "done", text: t("ops.queued") }
          : { kind: "done", text: r.result, tx: r.tx },
      )
      router.refresh()
    } catch {
      setPhase({ kind: "refused", reason: "failed" })
    }
  }

  return (
    <Sheet
      open={change !== null}
      onClose={close}
      title={change?.title ?? ""}
      locked={phase.kind === "asking"}
    >
      {change ? (
        <div className="flex flex-col gap-4">
          <p className="text-body-md text-pretty text-body">{change.line}</p>
          {phase.kind === "done" ? (
            <div className="flex items-start gap-3 rounded-lg bg-delivered-surface p-4 text-delivered">
              <Check className="mt-0.5 size-5 shrink-0" aria-hidden />
              <div className="min-w-0">
                <p className="font-semibold">{t("ops.done")}</p>
                <p className="text-body-sm">{phase.text}</p>
                {phase.tx ? <TxLink tx={phase.tx} /> : null}
              </div>
            </div>
          ) : (
            <>
              {needsAmount ? (
                <label className="flex flex-col gap-1.5">
                  <span className="text-body-sm font-semibold">{t("ops.amount")}</span>
                  <input
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    disabled={phase.kind === "asking"}
                    className={field}
                  />
                  <span className="text-[13px] text-mute">
                    {t("ops.amount.hint", { usd: usd(change.maxUsd ?? "0") })}
                  </span>
                </label>
              ) : null}
              <label className="flex flex-col gap-1.5">
                <span className="text-body-sm font-semibold">{t("ops.reason")}</span>
                <input
                  value={reason}
                  maxLength={200}
                  onChange={(e) => setReason(e.target.value)}
                  disabled={phase.kind === "asking"}
                  className={field}
                />
                <span className="text-[13px] text-mute">{t("ops.reason.hint")}</span>
              </label>
              {phase.kind === "refused" ? (
                <p role="alert" className="flex items-start gap-1.5 text-body-sm text-danger">
                  <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                  {tMaybe(`ops.refused.${phase.reason}`) ?? t("ops.refused.failed")}
                </p>
              ) : null}
            </>
          )}
          {phase.kind === "done" ? (
            <Button variant="secondary" onClick={close}>
              {t("ops.close")}
            </Button>
          ) : (
            <Button
              onClick={() => void confirm()}
              disabled={!ready || phase.kind === "asking"}
              busy={phase.kind === "asking"}
              aria-busy={phase.kind === "asking"}
            >
              {phase.kind === "asking" ? t("ops.confirming") : t("ops.confirm", { method })}
            </Button>
          )}
        </div>
      ) : null}
    </Sheet>
  )
}

function TxLink({ tx }: { tx: string }) {
  return (
    <a
      href={`${AEVUM_EXPLORER_URL}/tx/${tx}`}
      target="_blank"
      rel="noopener"
      className="mt-1 inline-flex items-center gap-1 font-mono text-[12px] underline-offset-4 hover:underline"
    >
      {shortAddress(tx)}
      <ArrowUpRight className="size-3.5" aria-hidden />
      <span className="sr-only">{t("nav.newTab")}</span>
    </a>
  )
}

/** An action button that opens the change, or says why this operator's role can't. */
function Act({
  can,
  label,
  onAct,
  variant = "secondary",
}: {
  can: boolean
  label: string
  onAct: () => void
  variant?: "secondary" | "quiet"
}) {
  return (
    <Button
      size="sm"
      variant={variant}
      disabled={!can}
      title={can ? undefined : t("ops.cantRole")}
      aria-description={can ? undefined : t("ops.cantRole")}
      onClick={onAct}
    >
      {label}
    </Button>
  )
}

// ------------------------------------------------------------------ the page

const SECTIONS = ["switches", "balances", "queue", "cards", "lookup", "numbers", "log"] as const

export function OpsConsole({
  roles,
  switches,
  payingOnChain,
  billers,
  gateway,
  balances,
  queue,
  cards,
  numbers,
  log,
  lookup,
}: {
  roles: OpsRole[]
  switches: Switches
  payingOnChain: boolean
  billers: BillerHealth[]
  gateway: GatewayHealth
  balances: Balances
  queue: Queue
  cards: Cards
  numbers: Numbers
  log: Log
  lookup: { q: string; day: string; found: Found | null } | null
}) {
  const [change, setChange] = useState<Change | null>(null)
  const can = (action: OpsAsk["action"]) => roles.includes(OPS_ACTION_ROLE[action])
  const roleWords = roles.map((r) => t(`ops.role.${r}` as MessageKey))
  const list = new Intl.ListFormat("en-GB", { type: "conjunction" }).format(roleWords)

  return (
    <div className="flex flex-col gap-8" data-wide>
      <div className="flex flex-col gap-4">
        <PageTitle title={t("ops.title")} line={t("ops.roles", { roles: list })} />
        <nav aria-label={t("ops.title")} className="flex flex-wrap gap-2">
          {SECTIONS.map((s) => (
            <a
              key={s}
              href={`#${s}`}
              className="inline-flex h-9 items-center rounded-full bg-wash px-4 text-[14px] font-semibold hover:bg-[color-mix(in_oklab,var(--color-wash),var(--color-ink)_6%)]"
            >
              {t(`ops.nav.${s}`)}
            </a>
          ))}
        </nav>
      </div>

      <SwitchesSection
        switches={switches}
        payingOnChain={payingOnChain}
        billers={billers}
        can={can}
        setChange={setChange}
      />
      <BalancesSection balances={balances} />
      <QueueSection queue={queue} can={can} setChange={setChange} />
      <CardsSection cards={cards} gateway={gateway} can={can} setChange={setChange} />
      <LookupSection lookup={lookup} />
      <NumbersSection numbers={numbers} />
      <LogSection log={log} />

      <ChangeSheet change={change} onClose={() => setChange(null)} />
    </div>
  )
}

type Acts = { can: (a: OpsAsk["action"]) => boolean; setChange: (c: Change) => void }

function Section({
  id,
  title,
  line,
  children,
}: {
  id: (typeof SECTIONS)[number]
  title: string
  line?: string
  children: ReactNode
}) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="flex scroll-mt-24 flex-col gap-3">
      <SectionHead id={`${id}-h`} title={title} line={line} />
      {children}
    </section>
  )
}

// ------------------------------------------------------------------ switches

function SwitchesSection({
  switches,
  payingOnChain,
  billers,
  can,
  setChange,
}: { switches: Switches; payingOnChain: boolean; billers: BillerHealth[] } & Acts) {
  const keys = ["paying", "card-purchases"] as const
  return (
    <Section id="switches" title={t("ops.nav.switches")} line={t("ops.switches.line")}>
      <Panel className="flex flex-col divide-y divide-rule py-2 sm:py-3">
        {keys.map((key) => {
          const s = switches[key]
          return (
            <div key={key} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="text-[15px] font-semibold">{t(`ops.switch.${key}`)}</p>
                <p className={cn("text-body-sm", s.on ? "text-mute" : "text-danger")}>
                  {s.on ? (
                    t(`ops.switch.${key}.on`)
                  ) : (
                    <>
                      {t("ops.switch.paused", { reason: s.reason ?? "" })}
                      {s.at ? (
                        <span className="ml-1.5 font-mono text-[12px]">
                          <When at={s.at} />
                        </span>
                      ) : null}
                    </>
                  )}
                </p>
                {key === "paying" && payingOnChain ? (
                  <p className="text-body-sm text-danger">{t("ops.switch.chain")}</p>
                ) : null}
              </div>
              <Act
                can={can("switch")}
                variant={s.on ? "secondary" : "quiet"}
                label={s.on ? t("ops.act.off") : t("ops.act.on")}
                onAct={() =>
                  setChange({
                    ask: { action: "switch", key, on: !s.on },
                    title: t(`ops.ask.switch.${key}.${s.on ? "off" : "on"}`),
                    line: t(s.on ? "ops.ask.line.switch" : "ops.ask.line.switch.on"),
                  })
                }
              />
            </div>
          )
        })}
      </Panel>
      <Panel>
        <p className="font-semibold">{t("ops.billers")}</p>
        <p className="text-body-sm text-mute">{t("ops.billers.line")}</p>
        <ul className="mt-2 divide-y divide-rule">
          {billers.map((b) => {
            const on = b.state !== "off"
            return (
              <li key={b.serviceId} className="flex flex-wrap items-center gap-3 py-2.5">
                <BillerLogo serviceId={b.serviceId} size="size-8" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold">{billerName(b.serviceId)}</p>
                  {b.offReason ? (
                    <p className="text-[13px] text-mute">
                      {t("ops.biller.off", { reason: b.offReason })}
                    </p>
                  ) : null}
                </div>
                <HealthPill state={b.state} />
                <Act
                  can={can("biller")}
                  variant={on ? "secondary" : "quiet"}
                  label={on ? t("ops.act.off") : t("ops.act.on")}
                  onAct={() =>
                    setChange({
                      ask: { action: "biller", serviceId: b.serviceId, on: !on },
                      title: t(on ? "ops.ask.biller.off" : "ops.ask.biller.on", {
                        biller: billerName(b.serviceId),
                      }),
                      line: t(on ? "ops.ask.line.biller" : "ops.ask.line.biller.on"),
                    })
                  }
                />
              </li>
            )
          })}
        </ul>
      </Panel>
    </Section>
  )
}

// ------------------------------------------------------------------ balances

function value(r: Balances["rows"][number], v: string | null) {
  if (v === null) return t("ops.unread")
  if (r.unit === "usd") return usd(v)
  if (r.unit === "kobo") return formatNaira(BigInt(v))
  // wei, read as whole and thousandths of a coin
  return `${(Number(BigInt(v) / 10n ** 12n) / 1e6).toLocaleString("en-GB", { maximumFractionDigits: 4 })} ${AEVUM_NATIVE_SYMBOL}`
}

function BalancesSection({ balances }: { balances: Balances }) {
  return (
    <Section id="balances" title={t("ops.nav.balances")} line={t("ops.balances.line")}>
      {balances.alarms.length ? (
        <div className="flex flex-col gap-2 rounded-xl bg-danger-surface p-4 text-danger">
          <p className="font-semibold">{t("ops.alarms")}</p>
          <ul className="flex flex-col gap-1 text-body-sm">
            {balances.alarms.map((a) => (
              <li key={`${a.kind}-${a.at}`} className="flex gap-2">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  <span className="font-mono text-[12px]">{a.kind}</span> · {a.message} ·{" "}
                  <When at={a.at} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <Panel className="py-2 sm:py-3">
        <ul className="divide-y divide-rule">
          {balances.rows.map((r) => {
            const [kind, key] = r.key.split(":")
            const name = key
              ? t("ops.balance.gas", { key })
              : t(`ops.balance.${kind}` as MessageKey)
            return (
              <li key={r.key} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold">{name}</p>
                  {r.address ? (
                    <p className="font-mono text-[12px] text-mute">{shortAddress(r.address)}</p>
                  ) : null}
                </div>
                <div className="text-right">
                  <p className="flex items-center justify-end gap-2 text-[15px] font-semibold tabular-nums">
                    {r.low ? (
                      <span className="rounded-full bg-warning-surface px-2 py-0.5 text-[12px] text-warning">
                        {t("ops.low")}
                      </span>
                    ) : null}
                    {value(r, r.value)}
                  </p>
                  {r.floor ? (
                    <p className="text-[12px] text-mute">
                      {t("ops.floor", { floor: value(r, r.floor) })}
                    </p>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ul>
      </Panel>
    </Section>
  )
}

// ------------------------------------------------------------------ queue

function QueueSection({ queue, can, setChange }: { queue: Queue } & Acts) {
  const groups = [
    ["late", queue.late],
    ["unresolved", queue.unresolved],
    ["reversed", queue.reversed],
    ["afterRefund", queue.afterRefund],
  ] as const
  return (
    <Section id="queue" title={t("ops.nav.queue")} line={t("ops.queue.line")}>
      <Panel className="flex flex-col gap-5">
        {groups.map(([key, rows]) => (
          <div key={key}>
            <p className="label text-mute">{t(`ops.queue.${key}`)}</p>
            {rows.length ? (
              <ul className="divide-y divide-rule">
                {rows.map((p) => (
                  <QueueItem key={p.id} p={p} group={key} can={can} setChange={setChange} />
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-body-sm text-mute">{t("ops.queue.empty")}</p>
            )}
          </div>
        ))}
      </Panel>
    </Section>
  )
}

function QueueItem({
  p,
  group,
  can,
  setChange,
}: { p: QueueRow; group: "late" | "unresolved" | "reversed" | "afterRefund" } & Acts) {
  const biller = billerName(p.serviceId)
  const onItsWay = group === "late" || group === "unresolved"
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <BillerLogo serviceId={p.serviceId} size="size-9" />
      <div className="min-w-0 flex-1">
        <a
          href={`/payments/${p.id}`}
          className="block truncate text-[15px] font-semibold underline-offset-4 hover:underline"
        >
          {biller} ·· {p.last4}
        </a>
        <p className="text-[13px] text-mute">
          {p.lastOutcome ? t("ops.last", { outcome: p.lastOutcome }) : t("ops.lastNone")}
          {p.heldAt ? (
            <>
              {" · "}
              <When at={p.heldAt} />
            </>
          ) : null}
        </p>
      </div>
      <StatusPill status={p.status as never} />
      <span className="w-16 text-right text-[15px] font-semibold tabular-nums">{usd(p.usd)}</span>
      <div className="flex w-full flex-wrap gap-2 pl-12">
        {onItsWay ? (
          <Act
            can={can("requery")}
            label={t("ops.act.requery")}
            onAct={() =>
              setChange({
                ask: { action: "requery", paymentId: p.id },
                title: t("ops.ask.requery", { biller }),
                line: t("ops.ask.line.requery"),
              })
            }
          />
        ) : null}
        {group === "unresolved" && p.chain === "held" && p.lastOutcome === "failed" ? (
          <Act
            can={can("refund")}
            label={t("ops.act.refund")}
            onAct={() =>
              setChange({
                ask: { action: "refund", paymentId: p.id },
                title: t("ops.ask.refund", { usd: usd(p.usd) }),
                line: t("ops.ask.line.refund"),
              })
            }
          />
        ) : null}
        {p.chain === "released" ? (
          <Act
            can={can("refundDelivered")}
            label={t("ops.act.refundDelivered")}
            onAct={() =>
              setChange({
                ask: { action: "refundDelivered", paymentId: p.id, usd: p.usd },
                title: t("ops.ask.refundDelivered"),
                line: t("ops.ask.line.refundDelivered"),
                maxUsd: p.usd,
              })
            }
          />
        ) : null}
      </div>
    </li>
  )
}

// ------------------------------------------------------------------ cards

function CardsSection({
  cards,
  gateway,
  can,
  setChange,
}: { cards: Cards; gateway: GatewayHealth } & Acts) {
  const agree = cards.cards.length - cards.differences
  return (
    <Section id="cards" title={t("ops.nav.cards")} line={t("ops.cards.line")}>
      <Panel className="flex flex-col gap-5">
        <p
          className={cn(
            "flex items-center gap-2 text-[15px] font-semibold",
            gateway.ready ? "text-delivered" : "text-danger",
          )}
        >
          {gateway.ready ? (
            <Check className="size-4" aria-hidden />
          ) : (
            <TriangleAlert className="size-4" aria-hidden />
          )}
          {gateway.ready
            ? t("ops.gateway.ready", { lanes: gateway.lanesFree })
            : t("ops.gateway.down")}
        </p>

        <div>
          <p className="label text-mute">{t("ops.cards.live")}</p>
          <p className="mt-1 text-body-sm">
            {cards.cards.length
              ? agree === 1
                ? t("ops.mirror.okOne")
                : t("ops.mirror.ok", { count: agree })
              : t("ops.mirror.none")}
          </p>
          <ul className="divide-y divide-rule">
            {cards.cards.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-semibold">
                    {c.name} {c.last4 ? `·· ${c.last4}` : ""}
                  </p>
                  <p className="font-mono text-[12px] text-mute">
                    {c.owner} · {c.state} · {c.issuerState ?? "?"} ·{" "}
                    {c.chainActive === null ? "?" : c.chainActive ? "active" : "inactive"}
                  </p>
                  {c.differs.includes("issuer") ? (
                    <p className="text-[13px] text-warning">
                      {t("ops.mirror.issuer", { issuer: c.issuerState ?? "?", ours: c.state })}
                    </p>
                  ) : null}
                  {c.differs.includes("chain") ? (
                    <p className="text-[13px] text-warning">{t("ops.mirror.chain")}</p>
                  ) : null}
                  {c.opsFrozenReason ? (
                    <p className="text-[13px] text-mute">
                      {t("ops.card.frozenBy", { reason: c.opsFrozenReason })}
                    </p>
                  ) : null}
                </div>
                {c.state === "ready" ? (
                  <Act
                    can={can("freeze")}
                    label={t("ops.act.freeze")}
                    onAct={() =>
                      setChange({
                        ask: { action: "freeze", cardId: c.id, on: true },
                        title: t("ops.ask.freeze.on", { last4: c.last4 ?? "" }),
                        line: t("ops.ask.line.freeze"),
                      })
                    }
                  />
                ) : c.opsFrozenReason ? (
                  <Act
                    can={can("freeze")}
                    variant="quiet"
                    label={t("ops.act.open")}
                    onAct={() =>
                      setChange({
                        ask: { action: "freeze", cardId: c.id, on: false },
                        title: t("ops.ask.freeze.off", { last4: c.last4 ?? "" }),
                        line: t("ops.ask.line.freeze.off"),
                      })
                    }
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </div>

        <div>
          <p className="label text-mute">{t("ops.owed")}</p>
          {cards.owed.length ? (
            <ul className="divide-y divide-rule">
              {cards.owed.map((o) => (
                <li key={o.id} className="py-2.5 text-body-sm">
                  <span className="font-semibold">{o.shop}</span> ·· {o.last4} ·{" "}
                  {t("ops.owed.row", {
                    held: usd(o.held),
                    captured: usd(o.captured),
                    owed: usd(o.owed),
                  })}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-body-sm text-mute">{t("ops.owed.empty")}</p>
          )}
        </div>

        <div>
          <p className="label text-mute">{t("ops.recent")}</p>
          {cards.recent.length ? (
            <ul className="divide-y divide-rule">
              {cards.recent.map((u) => (
                <li key={u.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <a
                      href={`/purchases/${u.id}`}
                      className="block truncate text-[15px] font-semibold underline-offset-4 hover:underline"
                    >
                      {u.shop} ·· {u.last4}
                    </a>
                    <p className="text-[13px] text-mute">
                      {u.status}
                      {u.declineReason ? ` · ${u.declineReason}` : ""}
                      {u.decidedMs !== null ? ` · ${duration(u.decidedMs)}` : ""} ·{" "}
                      <When at={u.at} />
                    </p>
                  </div>
                  <span className="text-[15px] font-semibold tabular-nums">{usd(u.asked)}</span>
                  <Act
                    can={can("reread")}
                    variant="quiet"
                    label={t("ops.act.reread")}
                    onAct={() =>
                      setChange({
                        ask: { action: "reread", purchaseId: u.id },
                        title: t("ops.ask.reread"),
                        line: t("ops.ask.line.reread"),
                      })
                    }
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-body-sm text-mute">{t("ops.recent.empty")}</p>
          )}
        </div>
      </Panel>
    </Section>
  )
}

// ------------------------------------------------------------------ look up

/** A record's field name in words: "lastOutcome" → "Last outcome", "txHash" → "Tx hash". */
const fieldName = (k: string) => {
  const w = k
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .toLowerCase()
  return w.charAt(0).toUpperCase() + w.slice(1)
}

function Record({ entries }: { entries: [string, unknown][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
      {entries
        .filter(([, v]) => v !== null && v !== undefined && v !== "")
        .map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="label text-mute">{fieldName(k)}</dt>
            <dd className="font-mono text-[12px] break-all">
              {typeof v === "string" && /^0x[0-9a-f]{64}$/i.test(v) ? (
                <a
                  href={`${AEVUM_EXPLORER_URL}/tx/${v}`}
                  target="_blank"
                  rel="noopener"
                  className="underline-offset-4 hover:underline"
                >
                  {v}
                </a>
              ) : (
                String(v)
              )}
            </dd>
          </div>
        ))}
    </dl>
  )
}

function LookupSection({
  lookup,
}: {
  lookup: { q: string; day: string; found: Found | null } | null
}) {
  const found = lookup?.found
  const none = found && !("needsDay" in found) && !found.payments.length && !found.purchases.length
  return (
    <Section id="lookup" title={t("ops.nav.lookup")} line={t("ops.lookup.line")}>
      <Panel className="flex flex-col gap-4">
        <form
          method="get"
          action="#lookup"
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
        >
          <label className="flex flex-1 flex-col gap-1.5">
            <span className="text-body-sm font-semibold">{t("ops.lookup.q")}</span>
            <input name="q" defaultValue={lookup?.q ?? ""} className={field} autoComplete="off" />
          </label>
          <label className="flex flex-col gap-1.5 sm:w-48">
            <span className="text-body-sm font-semibold">{t("ops.lookup.day")}</span>
            <input name="day" type="date" defaultValue={lookup?.day ?? ""} className={field} />
          </label>
          <Button type="submit" className="h-14">
            <Search className="size-4" aria-hidden />
            {t("ops.lookup.go")}
          </Button>
        </form>
        {found && "needsDay" in found ? (
          <p className="text-body-sm text-danger">{t("ops.lookup.needsDay")}</p>
        ) : null}
        {none ? (
          <p className="text-body-sm text-mute">{t("ops.lookup.none", { q: lookup?.q ?? "" })}</p>
        ) : null}
        {found?.payments.length ? (
          <div className="flex flex-col gap-3">
            <p className="label text-mute">{t("ops.lookup.payments")}</p>
            {found.payments.map(({ attempts, ...p }) => (
              <div key={String(p.id)} className="rounded-lg border border-rule p-4">
                <Record entries={Object.entries(p)} />
                {attempts.length ? (
                  <div className="mt-3 border-t border-rule pt-3">
                    <p className="label text-mute">{t("ops.lookup.attempts")}</p>
                    {attempts.map((a) => (
                      <div key={String(a.requestId)} className="mt-2">
                        <Record entries={Object.entries(a).filter(([k]) => k !== "paymentId")} />
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
        {found?.purchases.length ? (
          <div className="flex flex-col gap-3">
            <p className="label text-mute">{t("ops.lookup.purchases")}</p>
            {found.purchases.map(({ steps, ...u }) => (
              <div key={String(u.id)} className="rounded-lg border border-rule p-4">
                <Record entries={Object.entries(u)} />
                {steps.length ? (
                  <div className="mt-3 border-t border-rule pt-3">
                    <p className="label text-mute">{t("ops.lookup.steps")}</p>
                    {steps.map((s, i) => (
                      <div key={i} className="mt-2">
                        <Record entries={Object.entries(s).filter(([k]) => k !== "purchaseId")} />
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </Panel>
    </Section>
  )
}

// ------------------------------------------------------------------ numbers and the log

function NumbersSection({ numbers }: { numbers: Numbers }) {
  const tile = (label: string, value: string, sub?: string) => (
    <div className="rounded-2xl bg-wash p-4">
      <p className="text-body-sm text-mute">{label}</p>
      <p className="mt-1 font-display text-[30px] leading-none font-semibold tracking-[-0.045em] tabular-nums">
        {value}
      </p>
      {sub ? <p className="mt-2 text-[12px] text-mute">{sub}</p> : null}
    </div>
  )
  return (
    <Section id="numbers" title={t("ops.nav.numbers")} line={t("ops.numbers.line")}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tile(t("ops.n.payments"), String(numbers.payments))}
        {tile(
          t("ops.n.delivered"),
          String(numbers.delivered),
          numbers.deliveredPct === null
            ? undefined
            : t("ops.n.deliveredSub", { pct: `${numbers.deliveredPct}%` }),
        )}
        {tile(
          t("ops.n.median"),
          numbers.medianDeliverS === null ? "–" : duration(numbers.medianDeliverS * 1000),
        )}
        <div className="rounded-2xl bg-wash p-4">
          <p className="text-body-sm text-mute">{t("ops.n.back")}</p>
          {numbers.back.length ? (
            <ul className="mt-1 text-body-sm">
              {numbers.back.map((b) => (
                <li key={b.reason} className="flex justify-between gap-2">
                  <span>
                    {tMaybe(`ops.n.reason.${b.reason}`) ??
                      tMaybe(`payment.reason.${b.reason}`) ??
                      b.reason}
                  </span>
                  <span className="font-semibold tabular-nums">{b.n}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-body-sm">{t("ops.n.backNone")}</p>
          )}
        </div>
      </div>
    </Section>
  )
}

const LOG_TONE: Record<string, string> = {
  done: "bg-delivered-surface text-delivered",
  failed: "bg-danger-surface text-danger",
  expired: "bg-wash text-mute",
  prepared: "bg-wash text-mute",
  running: "bg-wash text-ink",
}

/** A log row in words: the change as it was asked ("Turn Ikeja Electric off", "Freeze card 1263"). */
function logHeadline(r: Log[number]): string {
  const p = r.params
  switch (p.action) {
    case "switch":
      return t(`ops.ask.switch.${p.key}.${p.on ? "on" : "off"}`)
    case "biller":
      return t(p.on ? "ops.ask.biller.on" : "ops.ask.biller.off", {
        biller: billerName(p.serviceId),
      })
    case "freeze":
      return t(p.on ? "ops.ask.freeze.on" : "ops.ask.freeze.off", { last4: r.last4 ?? "" })
    case "refundDelivered":
      return `${t("ops.action.refundDelivered")} · ${usd(p.usd)} · ${p.paymentId}`
    case "reread":
      return `${t("ops.action.reread")} · ${p.purchaseId}`
    default:
      return `${t(`ops.action.${p.action}` as MessageKey)} · ${p.paymentId}`
  }
}

function LogSection({ log }: { log: Log }) {
  return (
    <Section id="log" title={t("ops.nav.log")} line={t("ops.log.line")}>
      <Panel className="py-2 sm:py-3">
        {log.length ? (
          <ul className="divide-y divide-rule">
            {log.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-3">
                <span className="w-28 shrink-0 font-mono text-[12px] text-mute">
                  <When at={r.createdAt} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-semibold">{logHeadline(r)}</p>
                  <p className="text-body-sm">“{r.reason}”</p>
                  <p className="text-[13px] text-mute">
                    <span className="font-mono">{shortAddress(r.operator)}</span>
                    {r.result ? ` · ${r.result}` : ""}
                  </p>
                  {r.tx ? <TxLink tx={r.tx} /> : null}
                </div>
                <span
                  className={cn(
                    "inline-flex h-7 items-center rounded-full px-3 text-[13px] font-semibold",
                    LOG_TONE[r.state] ?? "bg-wash",
                  )}
                >
                  {tMaybe(`ops.log.state.${r.state}`) ?? r.state}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-2 text-body-sm text-mute">{t("ops.log.empty")}</p>
        )}
      </Panel>
    </Section>
  )
}
