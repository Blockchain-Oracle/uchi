"use client"
import type { SavedBillView, StickerView } from "@uchi/api"
import { STICKER_LIMITS } from "@uchi/config"
import { parseNaira } from "@uchi/core"
import { t } from "@uchi/i18n"
import { Check, Lock, Nfc, Printer } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { billerName } from "@/components/ui/biller"
import { Button, ButtonLink } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { CopyButton } from "@/components/ui/copy"
import { field } from "@/components/ui/field"
import { QR } from "@/components/ui/qr"
import { Sheet } from "@/components/ui/sheet"
import { api } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { naira } from "@/lib/app/format"
import { useLinkUrl } from "@/lib/app/link-url"
import { canWriteNfc, lockTag, type NfcProblem, nfcProblem, type RunNfc, writeUrl } from "./nfc"

const NAME_KEY = "uchi.askedBy"

/**
 * Make a tap sticker (flows/tap-sticker.md): name it, then write and lock it from Chrome on Android, or copy the
 * link into a free NFC app and print the QR anywhere else. Opened on a sticker already made, it picks up at writing.
 */
export function StickerSheet({
  open,
  onClose,
  bill,
  start,
  onChange,
}: {
  open: boolean
  onClose: () => void
  bill: SavedBillView
  start: StickerView | null
  onChange: () => void
}) {
  const [made, setMade] = useState<StickerView | null>(start)
  useEffect(() => {
    if (open) setMade(start)
  }, [open, start])
  return (
    <Sheet open={open} onClose={onClose} title={made ? t("sticker.made") : t("sticker.make")}>
      {made ? (
        <Write sticker={made} bill={bill} onChange={onChange} onDone={onClose} />
      ) : (
        <Form
          // a fresh form each time the sheet opens, with the bill's name as it is now (it may have been renamed)
          key={`${open}:${bill.label}`}
          bill={bill}
          onMade={(s) => {
            setMade(s)
            onChange()
          }}
        />
      )}
    </Sheet>
  )
}

function Form({ bill, onMade }: { bill: SavedBillView; onMade: (s: StickerView) => void }) {
  const [label, setLabel] = useState(bill.label)
  const [madeBy, setMadeBy] = useState("")
  const [amount, setAmount] = useState("")
  const [phone, setPhone] = useState("")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ id: string; values: Record<string, string> } | null>(
    null,
  )
  // a meter and a decoder text their token to the home's phone; a phone number gets it itself
  const needsPhone = bill.kind === "electricity" || bill.kind === "tv"
  const takesAmount = bill.kind === "electricity" || bill.kind === "airtime"
  useEffect(() => {
    setMadeBy(localStorage.getItem(NAME_KEY) ?? "")
    if (needsPhone)
      void api
        .stickerPhone()
        .then((r) => setPhone((old) => old || (r.phone ?? "")))
        .catch(() => undefined)
  }, [needsPhone])
  const kobo = amount.trim() ? parseNaira(amount) : null
  // the first thing still missing, in the order of the fields, said under the button while it can't be pressed
  const missing =
    label.trim().length === 0
      ? "label"
      : madeBy.trim().length === 0
        ? "madeBy"
        : amount.trim() && (kobo === null || kobo <= 0n)
          ? "amount"
          : needsPhone && !/^\d{11}$/.test(phone)
            ? "phone"
            : null
  const ready = missing === null

  const make = async () => {
    setBusy(true)
    setProblem(null)
    try {
      localStorage.setItem(NAME_KEY, madeBy.trim())
      const r = await api.makeSticker({
        savedBillId: bill.id,
        label: label.trim(),
        madeBy: madeBy.trim(),
        presetKobo: takesAmount && kobo ? kobo.toString() : null,
        phone: needsPhone ? phone : null,
      })
      if (r.kind === "condition") setProblem({ id: r.id, values: r.values })
      else onMade(r.sticker)
    } catch {
      setProblem({ id: "network", values: {} })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-[15px] text-body">{t(`sticker.line.${bill.kind as "electricity"}`)}</p>
      <label className="flex flex-col gap-1.5">
        <span className="text-[14px] font-semibold">{t("sticker.label")}</span>
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          maxLength={STICKER_LIMITS.labelMax}
          aria-label={t("sticker.label")}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[14px] font-semibold">
          {t("sticker.madeBy")}
          <span className="font-normal text-mute">{t("sticker.madeBy.help")}</span>
        </span>
        <input
          value={madeBy}
          onChange={(e) => setMadeBy(e.target.value)}
          maxLength={STICKER_LIMITS.madeByMax}
          aria-label={t("sticker.madeBy")}
          autoComplete="given-name"
          className={field}
        />
      </label>
      {takesAmount ? (
        <label className="flex flex-col gap-1.5">
          <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[14px] font-semibold">
            {t("sticker.preset")}
            <span className="font-normal text-mute">{t("sticker.preset.help")}</span>
          </span>
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d,.]/g, ""))}
            inputMode="decimal"
            placeholder="₦5,000"
            aria-label={t("sticker.preset")}
            className={cn(field, "digits")}
          />
        </label>
      ) : null}
      {needsPhone ? (
        <label className="flex flex-col gap-1.5">
          <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[14px] font-semibold">
            {t("sticker.phone")}
            <span className="font-normal text-mute">
              {t("sticker.phone.help", { biller: billerName(bill.serviceId) })}
            </span>
          </span>
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 11))}
            inputMode="numeric"
            autoComplete="tel-national"
            aria-label={t("sticker.phone")}
            className={cn(field, "digits")}
          />
        </label>
      ) : null}
      {problem ? <ConditionLine id={problem.id} values={problem.values} /> : null}
      <Button
        size="lg"
        className="w-full"
        busy={busy}
        disabled={!ready}
        onClick={() => void make()}
      >
        {t("sticker.create")}
      </Button>
      {missing && !busy ? (
        <p className="-mt-2 text-center text-[14px] text-mute">{t(`sticker.need.${missing}`)}</p>
      ) : null}
    </div>
  )
}

/** A stop the person pressed says nothing. */
type Shown = Exclude<NfcProblem, "stopped">

type Phase = "idle" | "writing" | "written" | "confirm-lock" | "locking" | "locked"

/** Write it, then lock it (Chrome on Android); elsewhere the link, an NFC app's steps and the QR to print. */
function Write({
  sticker,
  bill,
  onChange,
  onDone,
}: {
  sticker: StickerView
  bill: SavedBillView
  onChange: () => void
  onDone: () => void
}) {
  const url = useLinkUrl(sticker.id, "t")
  const [nfc, setNfc] = useState(false)
  const [phase, setPhase] = useState<Phase>(
    sticker.lockedAt ? "locked" : sticker.writtenAt ? "written" : "idle",
  )
  const [problem, setProblem] = useState<Shown | null>(null)
  const stop = useRef<AbortController | null>(null)
  useEffect(() => {
    setNfc(canWriteNfc())
    return () => stop.current?.abort()
  }, [])

  const run = async (what: "write" | "lock") => {
    setProblem(null)
    const c = new AbortController()
    stop.current = c
    setPhase(what === "write" ? "writing" : "locking")
    try {
      if (what === "write") await writeUrl(url, c.signal)
      else await lockTag(c.signal)
      await api
        .markSticker(sticker.id, what === "write" ? "written" : "locked")
        .catch(() => undefined)
      onChange()
      setPhase(what === "write" ? "written" : "locked")
      navigator.vibrate?.(60)
    } catch (e) {
      const p = nfcProblem(e)
      setProblem(p === "stopped" ? null : p)
      setPhase(what === "write" ? "idle" : "written")
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-4 rounded-[26px] border border-rule bg-card p-4">
        <div className="shrink-0 rounded-2xl bg-white p-1.5">
          <QR value={url} size={96} label={sticker.label} />
        </div>
        <div className="min-w-0">
          <p className="truncate font-display text-[20px] font-semibold tracking-[-0.02em]">
            {sticker.label}
          </p>
          <p className="text-[14px] text-mute">
            {billerName(bill.serviceId)} · •••• {bill.number.slice(-4)}
          </p>
          {sticker.presetKobo ? (
            <p className="text-[14px] text-mute">
              {t("sticker.preset.each", { amount: naira(sticker.presetKobo) })}
            </p>
          ) : null}
        </div>
      </div>

      {nfc ? (
        <NfcSteps phase={phase} problem={problem} run={run} setPhase={setPhase} stop={stop} />
      ) : (
        <AppSteps url={url} />
      )}

      <div className="flex flex-col gap-2 border-t border-rule pt-4">
        <ButtonLink
          href={`${url}/print`}
          target="_blank"
          rel="noopener"
          variant="secondary"
          className="w-full"
        >
          <Printer className="size-4" aria-hidden />
          {t("sticker.print")}
        </ButtonLink>
        <p className="text-center text-[13px] text-mute">{t("sticker.print.line")}</p>
        <Button variant="quiet" className="w-full" onClick={onDone}>
          {t("sticker.done")}
        </Button>
      </div>
    </div>
  )
}

function NfcSteps({
  phase,
  problem,
  run,
  setPhase,
  stop,
}: {
  phase: Phase
  problem: Shown | null
  run: RunNfc
  setPhase: (p: Phase) => void
  stop: { current: AbortController | null }
}) {
  const waiting = phase === "writing" || phase === "locking"
  return (
    <div className="flex flex-col gap-3">
      {waiting ? (
        <div className="flex flex-col items-center gap-4 rounded-[26px] bg-paper px-5 py-7 text-center">
          <span className="relative grid size-20 place-items-center">
            <span className="absolute inset-0 animate-ping rounded-[22px] border-2 border-ink/30 motion-reduce:animate-none" />
            <span className="grid size-20 place-items-center rounded-[22px] border-2 border-ink bg-card">
              <Nfc className="size-8" aria-hidden />
            </span>
          </span>
          <p className="text-[16px] font-semibold" role="status">
            {phase === "writing" ? t("sticker.write.hold") : t("sticker.lock.hold")}
          </p>
          <Button variant="quiet" size="sm" onClick={() => stop.current?.abort()}>
            {t("sticker.cancel")}
          </Button>
        </div>
      ) : null}
      {phase === "written" || phase === "confirm-lock" || phase === "locked" ? (
        <p className="flex items-center gap-2 text-[15px] font-semibold text-delivered">
          <Check className="size-4" aria-hidden />
          {phase === "locked" ? t("sticker.lockedDone") : t("sticker.written")}
        </p>
      ) : null}
      {problem ? (
        <p
          role="alert"
          className="rounded-2xl bg-warning-surface px-4 py-3 text-[15px] text-warning"
        >
          {t(`sticker.error.${problem}`)}
        </p>
      ) : null}
      {phase === "idle" ? (
        <Button size="lg" className="w-full" onClick={() => void run("write")}>
          <Nfc className="size-5" aria-hidden />
          {problem ? t("sticker.tryAgain") : t("sticker.write")}
        </Button>
      ) : null}
      {phase === "written" ? (
        <Button size="lg" className="w-full" onClick={() => setPhase("confirm-lock")}>
          <Lock className="size-4" aria-hidden />
          {problem ? t("sticker.tryAgain") : t("sticker.lock")}
        </Button>
      ) : null}
      {phase === "confirm-lock" ? (
        <div className="flex flex-col gap-3 rounded-2xl bg-warning-surface p-4">
          <p className="text-[15px] font-medium text-warning">{t("sticker.lock.warn")}</p>
          <Button size="lg" className="w-full" onClick={() => void run("lock")}>
            <Lock className="size-4" aria-hidden />
            {t("sticker.lock")}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

/** No Web NFC here: the link, and three steps for a free NFC app. */
function AppSteps({ url }: { url: string }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 rounded-2xl border border-rule bg-card py-1.5 pr-1.5 pl-4">
        <span className="min-w-0 flex-1 truncate text-[14px] text-mute">
          {url.replace(/^https?:\/\//, "")}
        </span>
        <CopyButton text={url} compact />
      </div>
      <p className="text-[14px] font-semibold">{t("sticker.app.title")}</p>
      <ol className="flex flex-col gap-2">
        {([1, 2, 3] as const).map((n) => (
          <li key={n} className="flex gap-3 text-[15px]">
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-ink text-[12px] font-semibold text-on-ink">
              {n}
            </span>
            {t(`sticker.app.${n}`)}
          </li>
        ))}
      </ol>
    </div>
  )
}
