"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { type DeviceView, NOTICE_TOPICS, type NoticeTopicId, type SettingsView } from "@uchi/api"
import { AEVUM_EXPLORER_URL, SITE_ORIGIN } from "@uchi/config"
import { t } from "@uchi/i18n"
import {
  ArrowUpRight,
  Bell,
  Download,
  Laptop,
  LogIn,
  LogOut,
  MapPin,
  Plus,
  Smartphone,
  Trash2,
} from "lucide-react"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { Toggle } from "@/components/app/card/new-card"
import { EmailField } from "@/components/app/email-field"
import { Identicon } from "@/components/app/identicon"
import { useMe } from "@/components/app/providers"
import { Send } from "@/components/app/send"
import { LangChoices } from "@/components/lang-switch"
import { Button, ButtonLink } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { CopyButton } from "@/components/ui/copy"
import { field } from "@/components/ui/field"
import { Label, PageTitle, Panel, SectionTitle, Skeleton } from "@/components/ui/panel"
import { QR } from "@/components/ui/qr"
import { Sheet } from "@/components/ui/sheet"
import { useHref } from "@/lib/app/base"
import { shortDate } from "@/lib/app/card"
import { api, type Condition, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { countdown, usd } from "@/lib/app/format"
import { signAccountOp } from "@/lib/app/ops"
import { useMethodName } from "@/lib/app/passkey"
import { pushIsOn, turnOffPush, turnOnPush, usePushSupport } from "@/lib/app/push"

export type SettingsTab = "account" | "devices" | "notifications" | "data"
const TABS: SettingsTab[] = ["account", "devices", "notifications", "data"]

/**
 * Settings (acceptance/S06.md D-S06-10): **Account** (the name on pay links, the address, Sign out), **Devices**
 * (each passkey, Add a device by QR, Remove), **Email & notifications** (the email, push, a switch per event) and
 * **Data** (Export, Delete account).
 */
export function SettingsPage({ tab: initial }: { tab: SettingsTab }) {
  const me = useMe()
  const href = useHref()
  const [tab, setTab] = useState<SettingsTab>(initial)
  // set once a deletion is through: its confirmation stays though the session it ended is gone
  const [deleted, setDeleted] = useState(false)
  // a deletion signed and on its way: its sheet stays though the erase ends the session before its answer comes
  const [holding, setHolding] = useState(false)
  const member = me.data?.signedIn === true
  const q = useQuery({ queryKey: keys.settings, queryFn: api.settings, enabled: member })
  const pick = (next: SettingsTab) => {
    setTab(next)
    const url = new URL(window.location.href)
    if (next === "account") url.searchParams.delete("tab")
    else url.searchParams.set("tab", next)
    window.history.replaceState(null, "", url)
  }
  // opened on a tab: on a phone the row scrolls sideways, so bring that tab into view (as Activity does)
  const tabs = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (initial === "account" || !member) return
    tabs.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "center" })
  }, [initial, member])
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <PageTitle title={t("settings.title")} />
      {deleted ? (
        <Deleted />
      ) : me.isPending ? (
        <Skeleton className="h-40 w-full rounded-[30px]" />
      ) : !member && !holding ? (
        <Panel className="flex flex-col items-start gap-3">
          <p className="text-[15px] text-body">{t("settings.signedOut")}</p>
          <ButtonLink href={href("/sign-in?next=/settings")}>
            <LogIn className="size-4" aria-hidden />
            {t("app.account.signIn")}
          </ButtonLink>
        </Panel>
      ) : (
        <>
          <div
            ref={tabs}
            role="tablist"
            aria-label={t("settings.title")}
            className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0"
          >
            {TABS.map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => pick(id)}
                className={cn(
                  "inline-flex h-10 shrink-0 items-center rounded-full px-4 text-[14px] font-semibold whitespace-nowrap transition-colors",
                  tab === id ? "bg-ink text-on-ink" : "bg-wash text-ink hover:bg-rule",
                )}
              >
                {t(`settings.tab.${id}`)}
              </button>
            ))}
          </div>
          {!q.data ? (
            <Skeleton className="h-60 w-full rounded-xl" />
          ) : tab === "account" ? (
            <AccountTab s={q.data} />
          ) : tab === "devices" ? (
            <DevicesTab s={q.data} />
          ) : tab === "notifications" ? (
            <NotificationsTab s={q.data} />
          ) : (
            <DataTab onDeleted={() => setDeleted(true)} onHolding={setHolding} />
          )}
        </>
      )}
    </div>
  )
}

// ── Account ─────────────────────────────────────────────────────────────────────────────────────

function AccountTab({ s }: { s: SettingsView }) {
  const qc = useQueryClient()
  const router = useRouter()
  const href = useHref()
  const [name, setName] = useState(s.displayName ?? "")
  const [saved, setSaved] = useState<"idle" | "saving" | "saved">("idle")
  const dirty = name.trim() !== (s.displayName ?? "")
  async function save() {
    setSaved("saving")
    await api.setName(name.trim()).catch(() => undefined)
    await qc.invalidateQueries({ queryKey: keys.settings })
    await qc.invalidateQueries({ queryKey: keys.me })
    setSaved("saved")
  }
  return (
    <div className="flex flex-col gap-5">
      <Panel className="flex flex-col gap-4">
        <div className="flex items-center gap-4">
          <Identicon address={s.address} className="size-14 shrink-0" />
          <div className="min-w-0">
            <p className="truncate font-display text-[20px] font-semibold tracking-[-0.02em]">
              {s.displayName ?? t("settings.account.noName")}
            </p>
            <p className="text-body-sm text-mute">
              {t("settings.account.since", { date: shortDate(s.createdAt) })}
            </p>
          </div>
        </div>
        <label className="flex flex-col gap-1.5">
          <span className="text-[15px] font-semibold">{t("settings.account.name")}</span>
          <span className="text-body-sm text-mute">{t("settings.account.nameLine")}</span>
          <span className="mt-1 flex flex-col gap-2 sm:flex-row">
            <input
              value={name}
              maxLength={40}
              onChange={(e) => {
                setName(e.target.value)
                setSaved("idle")
              }}
              placeholder={t("settings.account.namePlaceholder")}
              // grows along the row only: in the phone's column, flex-1 would collapse its height
              className={cn(field, "min-w-0 sm:flex-1")}
            />
            <Button
              size="lg"
              variant="secondary"
              className="sm:h-auto sm:self-stretch"
              disabled={!dirty}
              busy={saved === "saving"}
              onClick={() => void save()}
            >
              {saved === "saved" && !dirty
                ? t("settings.account.saved")
                : t("settings.account.save")}
            </Button>
          </span>
        </label>
      </Panel>
      <Panel className="flex flex-col gap-3">
        <Label>{t("settings.lang.title")}</Label>
        <p className="text-body-sm text-pretty text-mute">{t("settings.lang.line")}</p>
        <LangChoices className="-ml-1 flex-wrap" />
      </Panel>
      <Panel className="flex flex-col gap-3">
        <Label>{t("add.address")}</Label>
        <p className="digits text-[15px] leading-relaxed break-all">{s.address}</p>
        <div className="flex flex-wrap gap-2">
          <CopyButton
            text={s.address}
            label={t("app.account.copy")}
            className="h-11 px-5 text-[15px]"
          />
          <a
            href={`${AEVUM_EXPLORER_URL}/address/${s.address}`}
            target="_blank"
            rel="noopener"
            className="inline-flex h-11 items-center gap-1.5 rounded-full border border-rule bg-card px-5 text-[15px] font-semibold hover:bg-paper"
          >
            {t("settings.account.explorer")}
            <ArrowUpRight className="size-4" aria-hidden />
          </a>
        </div>
      </Panel>
      <Button
        variant="secondary"
        className="w-fit"
        onClick={async () => {
          await api.signOut().catch(() => undefined)
          qc.setQueryData(keys.me, { signedIn: false })
          qc.removeQueries()
          router.push(href("/"))
        }}
      >
        <LogOut className="size-4" aria-hidden />
        {t("app.account.signOut")}
      </Button>
    </div>
  )
}

// ── Devices ─────────────────────────────────────────────────────────────────────────────────────

function DevicesTab({ s }: { s: SettingsView }) {
  const qc = useQueryClient()
  const method = useMethodName()
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<DeviceView | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<Condition | { kind: "text"; text: string } | null>(null)
  const active = s.devices.filter((d) => d.state === "active")

  async function remove(d: DeviceView) {
    setBusy(true)
    setNote(null)
    const prepared = await api.deviceRemove(d.credentialId).catch(() => null)
    const out = prepared ? await signAccountOp(prepared) : ({ kind: "failed" } as const)
    setBusy(false)
    if (out.kind === "done" || out.kind === "slow") {
      setRemoving(null)
      await qc.invalidateQueries({ queryKey: keys.settings })
      return
    }
    setNote(
      out.kind === "condition"
        ? out
        : {
            kind: "text",
            text:
              out.kind === "cancelled"
                ? t("settings.devices.cancelled")
                : t("settings.devices.failed"),
          },
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-body-md text-pretty text-mute">{t("settings.devices.line")}</p>
      <ul className="divide-y divide-rule overflow-hidden rounded-xl border border-rule bg-card">
        {s.devices.map((d) => (
          <li key={d.credentialId} className="flex items-center gap-3 px-4 py-4 sm:px-5">
            <span className="grid size-11 shrink-0 place-items-center rounded-full bg-wash">
              {/(iphone|android|phone|ipad)/i.test(d.name ?? "") ? (
                <Smartphone className="size-5" aria-hidden />
              ) : (
                <Laptop className="size-5" aria-hidden />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="truncate font-semibold">{d.name ?? t("devices.unnamed")}</span>
                {d.thisOne ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-wash px-2 py-0.5 text-[12px] font-semibold">
                    <MapPin className="size-3.5" aria-hidden />
                    {t("settings.devices.this")}
                  </span>
                ) : null}
                {d.state === "pending" ? (
                  <span className="rounded-full bg-butter px-2 py-0.5 text-[12px] font-semibold">
                    {t("settings.devices.pending")}
                  </span>
                ) : null}
              </span>
              <span className="block text-body-sm text-mute">
                {t("settings.devices.added", { date: shortDate(d.createdAt) })}
                {d.lastUsedAt
                  ? ` · ${t("settings.devices.used", { date: shortDate(d.lastUsedAt) })}`
                  : ""}
              </span>
            </span>
            {d.state === "active" && !d.thisOne && active.length > 1 ? (
              <Button
                variant="quiet"
                size="sm"
                onClick={() => {
                  setNote(null)
                  setRemoving(d)
                }}
              >
                {t("settings.devices.remove")}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {active.length === 1 ? (
        <p className="text-body-sm text-pretty text-mute">{t("settings.devices.onlyOne")}</p>
      ) : null}
      <Button className="w-fit" onClick={() => setAdding(true)}>
        <Plus className="size-4" aria-hidden />
        {t("settings.devices.add")}
      </Button>
      <AddDevice open={adding} onClose={() => setAdding(false)} />
      <Sheet
        open={!!removing}
        onClose={() => setRemoving(null)}
        locked={busy}
        title={
          removing?.name
            ? t("settings.devices.removeTitle", {
                name: removing.name,
                date: shortDate(removing.createdAt),
              })
            : t("settings.devices.removeTitleUnnamed", {
                date: removing ? shortDate(removing.createdAt) : "",
              })
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-body-md text-pretty">{t("settings.devices.removeBody")}</p>
          {note ? <Note note={note} /> : null}
          <Button size="lg" busy={busy} onClick={() => removing && void remove(removing)}>
            {t("settings.devices.removeCta", { method })}
          </Button>
        </div>
      </Sheet>
    </div>
  )
}

/**
 * Add a device (D-S06-11): a QR of a one-use link for ten minutes; the new phone makes a passkey for this account;
 * both screens show the same four digits; this device adds it on Aevum with one Face ID, and the new phone is in.
 */
function AddDevice({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const method = useMethodName()
  const [joinId, setJoinId] = useState<string | null>(null)
  // the link is in the start's answer only: the server keeps just its hash, so polling never returns it
  const [link, setLink] = useState<string | null>(null)
  const [start, setStart] = useState<Condition | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<Condition | { kind: "text"; text: string } | null>(null)
  const [now, setNow] = useState(Date.now())
  const q = useQuery({
    queryKey: keys.join(joinId ?? ""),
    queryFn: () => api.joinView(joinId ?? ""),
    enabled: open && !!joinId,
    refetchInterval: (query) => {
      const st = query.state.data?.state
      return st === "added" || st === "cancelled" || st === "expired" || st === "failed"
        ? false
        : 2_000
    },
  })
  const j = q.data

  // a fresh link each time it opens; the old one is cancelled when it closes
  useEffect(() => {
    if (!open) return
    let gone = false
    setNote(null)
    setStart(null)
    api
      .joinStart()
      .then((r) => {
        if (gone) return
        if ("kind" in r) setStart(r)
        else {
          setJoinId(r.id)
          setLink(r.url)
        }
      })
      .catch(() => setStart({ kind: "condition", id: "session-expired", values: {} }))
    return () => {
      gone = true
    }
  }, [open])
  useEffect(() => {
    if (!open) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [open])

  function close() {
    if (joinId && j && (j.state === "waiting" || j.state === "joined"))
      void api.joinCancel(joinId).catch(() => undefined)
    setJoinId(null)
    setLink(null)
    void qc.invalidateQueries({ queryKey: keys.settings })
    onClose()
  }

  async function add() {
    if (!joinId) return
    setBusy(true)
    setNote(null)
    const prepared = await api.deviceAdd(joinId).catch(() => null)
    const out = prepared ? await signAccountOp(prepared) : ({ kind: "failed" } as const)
    setBusy(false)
    await q.refetch()
    if (out.kind === "done" || out.kind === "slow") {
      void qc.invalidateQueries({ queryKey: keys.settings })
      return
    }
    setNote(
      out.kind === "condition"
        ? out
        : {
            kind: "text",
            text:
              out.kind === "cancelled"
                ? t("settings.devices.cancelled")
                : t("settings.devices.failed"),
          },
    )
  }

  const left = j ? Date.parse(j.expiresAt) - now : 0
  return (
    <Sheet open={open} onClose={close} locked={busy} title={t("settings.devices.addTitle")}>
      {start ? (
        <ConditionLine id={start.id} values={start.values} />
      ) : !j ? (
        <Skeleton className="h-72 w-full rounded-xl" />
      ) : j.state === "waiting" ? (
        <div className="flex flex-col items-center gap-4 text-center">
          <p className="text-body-md text-pretty">{t("settings.devices.scan")}</p>
          {link ? (
            <div className="rounded-[20px] bg-white p-3 ring-1 ring-rule">
              <QR value={link} size={200} label={t("settings.devices.qrLabel")} />
            </div>
          ) : null}
          <p className="text-body-sm text-mute">
            {left > 0
              ? t("settings.devices.expires", { time: countdown(Date.parse(j.expiresAt), now) })
              : t("condition.device-join-expired")}
          </p>
          {link ? <CopyButton text={link} label={t("settings.devices.copyLink")} /> : null}
          <p className="text-body-sm text-pretty text-mute">{t("settings.devices.scanNote")}</p>
        </div>
      ) : j.state === "joined" || j.state === "adding" ? (
        <div className="flex flex-col gap-4">
          <p className="font-display text-[22px] leading-tight font-semibold tracking-[-0.03em] text-balance">
            {t("settings.devices.wants", { name: j.deviceName ?? t("devices.unnamed") })}
          </p>
          <div className="flex flex-col items-center gap-1 rounded-lg bg-paper p-5">
            <Label>{t("settings.devices.match")}</Label>
            <p className="digits font-display text-[40px] font-semibold tracking-[0.2em]">
              {j.match}
            </p>
          </div>
          <p className="text-body-sm text-pretty text-mute">{t("settings.devices.matchLine")}</p>
          {note ? <Note note={note} /> : null}
          <Button size="lg" busy={busy || j.state === "adding"} onClick={() => void add()}>
            {t("settings.devices.addCta", { method })}
          </Button>
          <Button variant="quiet" size="lg" disabled={busy} onClick={close}>
            {t("settings.devices.notMe")}
          </Button>
        </div>
      ) : j.state === "added" ? (
        <div className="flex flex-col gap-4">
          <p className="font-display text-[22px] font-semibold tracking-[-0.03em]">
            {t("settings.devices.addedTitle", { name: j.deviceName ?? t("devices.unnamed") })}
          </p>
          <p className="text-body-md text-pretty text-mute">{t("settings.devices.addedLine")}</p>
          <Button size="lg" onClick={close}>
            {t("app.done")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <ConditionLine id="device-join-expired" />
          <Button
            variant="secondary"
            onClick={() => {
              setJoinId(null)
              setLink(null)
              setNote(null)
              api
                .joinStart()
                .then((r) => {
                  if ("kind" in r) return setStart(r)
                  setJoinId(r.id)
                  setLink(r.url)
                })
                .catch(() => undefined)
            }}
          >
            {t("settings.devices.newLink")}
          </Button>
        </div>
      )}
    </Sheet>
  )
}

// ── Email & notifications ───────────────────────────────────────────────────────────────────────

function NotificationsTab({ s }: { s: SettingsView }) {
  const qc = useQueryClient()
  const support = usePushSupport()
  const [here, setHere] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    void pushIsOn().then(setHere)
  }, [])
  async function on() {
    setBusy(true)
    setNote(null)
    const r = await turnOnPush()
    setBusy(false)
    if (r === "on") setHere(true)
    else setNote(t(`settings.push.${r === "off" ? "failed" : r}`))
    void qc.invalidateQueries({ queryKey: keys.settings })
  }
  async function off() {
    setBusy(true)
    await turnOffPush()
    setBusy(false)
    setHere(false)
    void qc.invalidateQueries({ queryKey: keys.settings })
  }
  return (
    <div className="flex flex-col gap-5">
      <Panel>
        <EmailField
          owner="account"
          title={t("settings.email.title")}
          body={t("email.account.uses")}
        />
      </Panel>
      <Panel className="flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-wash">
            <Bell className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[16px] font-semibold">{t("settings.push.title")}</p>
            <p className="text-body-sm text-pretty text-mute">
              {here
                ? t("settings.push.onHere")
                : s.pushOn
                  ? t("settings.push.onElsewhere")
                  : t("settings.push.line")}
            </p>
          </div>
        </div>
        {support === "needs-home-screen" ? (
          <p className="rounded-lg bg-butter px-4 py-3 text-body-sm text-pretty">
            {t("settings.push.iphone")}
          </p>
        ) : support === "unsupported" ? (
          <p className="text-body-sm text-mute">{t("settings.push.unsupported")}</p>
        ) : support === "denied" ? (
          <p className="text-body-sm text-pretty text-mute">{t("settings.push.denied")}</p>
        ) : here ? (
          <Button variant="secondary" className="w-fit" busy={busy} onClick={() => void off()}>
            {t("settings.push.off")}
          </Button>
        ) : (
          <Button className="w-fit" busy={busy} onClick={() => void on()}>
            {t("settings.push.on")}
          </Button>
        )}
        {note ? <p className="text-body-sm">{note}</p> : null}
      </Panel>
      <section className="flex flex-col gap-3">
        <SectionTitle>{t("settings.notify.title")}</SectionTitle>
        <p className="text-body-sm text-pretty text-mute">{t("settings.notify.line")}</p>
        <Panel className="flex flex-col divide-y divide-rule py-2 sm:py-2">
          {NOTICE_TOPICS.map((topic) => (
            <TopicSwitch key={topic} topic={topic} on={s.prefs[topic] !== false} />
          ))}
        </Panel>
      </section>
    </div>
  )
}

function TopicSwitch({ topic, on }: { topic: NoticeTopicId; on: boolean }) {
  const qc = useQueryClient()
  const [value, setValue] = useState(on)
  useEffect(() => setValue(on), [on])
  if (topic === "security")
    return (
      <div className="flex items-center justify-between gap-4 py-3">
        <span className="min-w-0">
          <span className="block text-[15px] font-semibold">{t("settings.notify.security")}</span>
          <span className="block text-body-sm text-mute">{t("settings.notify.securityLine")}</span>
        </span>
        <span className="shrink-0 text-body-sm font-semibold text-mute">
          {t("settings.notify.always")}
        </span>
      </div>
    )
  return (
    <Toggle
      id={`topic-${topic}`}
      on={value}
      onChange={async (next) => {
        setValue(next)
        await api.setPref(topic, next).catch(() => setValue(!next))
        void qc.invalidateQueries({ queryKey: keys.settings })
      }}
      label={t(`settings.notify.${topic}`)}
      line={t(`settings.notify.${topic}Line`)}
    />
  )
}

// ── Data ────────────────────────────────────────────────────────────────────────────────────────

/** The end of a deletion, shown in the page: the erase ends this browser's session, so it can't live in a signed-in view. */
function Deleted() {
  const qc = useQueryClient()
  const router = useRouter()
  const href = useHref()
  return (
    <Panel className="flex flex-col items-start gap-3">
      <p className="font-display text-[22px] font-semibold tracking-[-0.03em]">
        {t("settings.delete.done")}
      </p>
      <p className="text-body-md text-pretty text-mute">{t("settings.delete.doneLine")}</p>
      <Button
        size="lg"
        onClick={() => {
          qc.removeQueries()
          router.push(href("/"))
        }}
      >
        {t("app.done")}
      </Button>
    </Panel>
  )
}

function DataTab({
  onDeleted,
  onHolding,
}: {
  onDeleted: () => void
  onHolding: (on: boolean) => void
}) {
  const [deleting, setDeleting] = useState(false)
  return (
    <div className="flex flex-col gap-5">
      <Panel className="flex flex-col gap-3">
        <p className="text-[16px] font-semibold">{t("settings.data.export")}</p>
        <p className="text-body-sm text-pretty text-mute">{t("settings.data.exportLine")}</p>
        <a
          href="/api/activity/csv?tab=all"
          download
          className="inline-flex h-11 w-fit items-center gap-2 rounded-full border border-rule bg-card px-5 text-[15px] font-semibold hover:bg-paper"
        >
          <Download className="size-4" aria-hidden />
          {t("settings.data.exportCta")}
        </a>
      </Panel>
      <Panel className="flex flex-col gap-3">
        <p className="text-[16px] font-semibold">{t("settings.data.delete")}</p>
        <p className="text-body-sm text-pretty text-mute">{t("settings.data.deleteLine")}</p>
        <Button variant="secondary" className="w-fit" onClick={() => setDeleting(true)}>
          <Trash2 className="size-4" aria-hidden />
          {t("settings.data.deleteCta")}
        </Button>
      </Panel>
      <DeleteAccount
        open={deleting}
        onClose={() => setDeleting(false)}
        onDeleted={onDeleted}
        onHolding={onHolding}
      />
      {/* what we keep and why, on the site: the same pages its footer links */}
      <nav
        aria-label={t("settings.data.legal")}
        className="flex flex-wrap gap-x-5 gap-y-2 px-1 text-body-sm"
      >
        {(["privacy", "terms", "status"] as const).map((k) => (
          <a
            key={k}
            href={`${SITE_ORIGIN}/${k}`}
            className="inline-flex items-center gap-0.5 font-medium text-mute underline-offset-4 hover:text-ink hover:underline"
          >
            {t(`nav.${k}`)}
            <ArrowUpRight className="size-3.5" aria-hidden />
          </a>
        ))}
      </nav>
    </div>
  )
}

/**
 * Delete account (D-S06-12): refused while money is moving; otherwise the read-back of what stays on Aevum (with Send
 * out) and what goes, then one Face ID that stops every allowance on chain before the records are removed.
 */
function DeleteAccount({
  open,
  onClose,
  onDeleted,
  onHolding,
}: {
  open: boolean
  onClose: () => void
  onDeleted: () => void
  onHolding: (on: boolean) => void
}) {
  const qc = useQueryClient()
  const href = useHref()
  const method = useMethodName()
  const [sending, setSending] = useState(false)
  const [busy, setBusy] = useState(false)
  const [signed, setSigned] = useState(false)
  const [note, setNote] = useState<Condition | { kind: "text"; text: string } | null>(null)
  const rb = useQuery({
    queryKey: ["delete-read-back"],
    queryFn: api.deleteReadBack,
    enabled: open,
    staleTime: 0,
  })
  async function go() {
    setBusy(true)
    setNote(null)
    const prepared = await api.deletePrepare().catch(() => null)
    let wasSigned = false
    const out = prepared
      ? await signAccountOp(prepared, () => {
          wasSigned = true
          setSigned(true)
          onHolding(true)
        })
      : ({ kind: "failed" } as const)
    setBusy(false)
    setSigned(false)
    // once signed, a session that ended can only be the erase's doing: the account is deleted
    // (the submit's own answer can be lost as the account it answers for goes: then ask who's signed in)
    const erased =
      out.kind === "done" ||
      out.kind === "slow" ||
      (wasSigned && out.kind === "condition" && out.id === "session-expired") ||
      (wasSigned &&
        out.kind === "failed" &&
        (await api
          .me()
          .then((m) => !m.signedIn)
          .catch(() => false)))
    if (erased) {
      // this browser signs out now rather than at the next check, and the page says what happened
      await api.signOut().catch(() => undefined)
      qc.setQueryData(keys.me, { signedIn: false })
      onDeleted()
      return
    }
    onHolding(false)
    setNote(
      out.kind === "condition"
        ? out
        : {
            kind: "text",
            text:
              out.kind === "cancelled"
                ? t("settings.delete.cancelled")
                : t("settings.delete.failed"),
          },
    )
  }
  const r = rb.data
  return (
    <Sheet open={open} onClose={onClose} locked={busy} title={t("settings.delete.title")}>
      {!r ? (
        <Skeleton className="h-60 w-full rounded-xl" />
      ) : r.kind === "condition" ? (
        <div className="flex flex-col gap-4">
          {/* what's still moving, with the way to it */}
          <ConditionLine
            id={r.id}
            values={r.values}
            action={
              r.values.id && (r.id === "payment-in-flight" || r.id === "purchase-held") ? (
                <ButtonLink
                  size="sm"
                  variant="secondary"
                  href={href(
                    r.id === "payment-in-flight"
                      ? `/payments/${r.values.id}`
                      : `/purchases/${r.values.id}`,
                  )}
                >
                  {r.id === "payment-in-flight"
                    ? t("settings.delete.openPayment")
                    : t("settings.delete.openPurchase")}
                </ButtonLink>
              ) : null
            }
          />
          <p className="text-body-sm text-pretty text-mute">{t("settings.delete.notNow")}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2 rounded-lg border border-rule bg-paper p-4">
            <Label>{t("settings.delete.stays")}</Label>
            <p className="amount font-display text-[28px] font-semibold tracking-[-0.03em]">
              {usd(r.balance)}
            </p>
            <p className="text-body-sm text-pretty text-mute">
              {BigInt(r.balance) > 0n
                ? t("settings.delete.staysLine")
                : t("settings.delete.staysLineEmpty")}
            </p>
            {BigInt(r.balance) > 0n ? (
              <Button variant="secondary" className="w-fit" onClick={() => setSending(true)}>
                {t("settings.delete.sendOut")}
              </Button>
            ) : null}
          </div>
          <div className="flex flex-col gap-2">
            <Label>{t("settings.delete.goes")}</Label>
            <ul className="flex flex-col gap-1.5 text-body-md">
              {/* a count of one reads as one ("1 card closed") */}
              {r.allowances > 0 ? (
                <li>
                  {r.allowances === 1
                    ? t("settings.delete.allowances.one")
                    : t("settings.delete.allowances", { n: String(r.allowances) })}
                </li>
              ) : null}
              {r.openInvoices > 0 ? (
                <li>
                  {r.openInvoices === 1
                    ? t("settings.delete.invoices.one")
                    : t("settings.delete.invoices", { n: String(r.openInvoices) })}
                </li>
              ) : null}
              {r.cards > 0 ? (
                <li>
                  {r.cards === 1
                    ? t("settings.delete.cards.one")
                    : t("settings.delete.cards", { n: String(r.cards) })}
                </li>
              ) : null}
              {records(r.savedBills, r.payments) ? (
                <li>{records(r.savedBills, r.payments)}</li>
              ) : null}
              <li>{t("settings.delete.rest")}</li>
            </ul>
          </div>
          <p className="text-body-sm text-pretty text-mute">{t("settings.delete.return")}</p>
          {note ? <Note note={note} /> : null}
          <Button size="lg" busy={busy} onClick={() => void go()}>
            {t("settings.delete.cta", { method })}
          </Button>
          {signed ? (
            <p role="status" className="-mt-2 text-center text-body-sm text-pretty text-mute">
              {t("settings.delete.signed")}
            </p>
          ) : null}
        </div>
      )}
      <Send
        open={sending}
        onClose={() => {
          setSending(false)
          void rb.refetch()
        }}
      />
    </Sheet>
  )
}

/** "3 saved bills and 24 payment records", one of them alone, or nothing for an empty account. */
function records(bills: number, payments: number): string | null {
  const b =
    bills === 0
      ? null
      : bills === 1
        ? t("settings.delete.bills.one")
        : t("settings.delete.bills", { n: String(bills) })
  const p =
    payments === 0
      ? null
      : payments === 1
        ? t("settings.delete.payments.one")
        : t("settings.delete.payments", { n: String(payments) })
  return b && p ? t("settings.delete.records", { bills: b, payments: p }) : (b ?? p)
}

function Note({ note }: { note: Condition | { kind: "text"; text: string } }) {
  return note.kind === "condition" ? (
    <ConditionLine id={note.id} values={note.values} />
  ) : (
    <p role="status" className="text-body-sm">
      {note.text}
    </p>
  )
}
