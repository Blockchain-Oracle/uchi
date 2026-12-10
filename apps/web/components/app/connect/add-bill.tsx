"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { ConnectBill, NameCheckAnswer } from "@uchi/api"
import { type BillKind, networkFor } from "@uchi/config"
import { fieldDigits, nigerianPhone } from "@uchi/core"
import { t } from "@uchi/i18n"
import { BadgeCheck } from "lucide-react"
import { useState } from "react"
import { Pick } from "@/components/app/card/new-card"
import { BillerLogo, billerName } from "@/components/ui/biller"
import { Button } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { Label } from "@/components/ui/panel"
import { api, keys } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { specFor } from "../pay/spec"

/** The kinds a bill can be added from /connect; exam PINs are saved from Pay, where their plan is chosen. */
const KINDS = ["electricity", "airtime", "data", "tv"] as const satisfies readonly BillKind[]

/**
 * "+ Add a bill" inside /connect (flows/allowance.md step 3): kind, biller, number, the biller's own name check, then
 * saved and chosen. The name saved is the one the server reads from the biller, never the page's (Codex #4).
 */
export function AddBill({
  onSaved,
  onCancel,
}: {
  onSaved: (b: ConnectBill) => void
  onCancel: (() => void) | null
}) {
  const qc = useQueryClient()
  const [kind, setKind] = useState<(typeof KINDS)[number]>("electricity")
  const [biller, setBiller] = useState<string | null>(null)
  const [number, setNumber] = useState("")
  const [meterType, setMeterType] = useState<"prepaid" | "postpaid">("prepaid")
  const [check, setCheck] = useState<NameCheckAnswer | null>(null)
  const [busy, setBusy] = useState<null | "checking" | "saving">(null)
  const [problem, setProblem] = useState<string | null>(null)
  const spec = specFor(kind, biller)
  const catalogue = useQuery({
    queryKey: keys.catalogue(kind),
    queryFn: () => api.catalogue(kind),
    staleTime: 60_000,
  })
  const services = (catalogue.data?.services ?? []).filter((s) => s.on)
  const valid = number.length >= spec.digits[0] && number.length <= spec.digits[1]
  const variant = kind === "electricity" ? meterType : null
  const found = check?.kind === "found" ? check : null
  const canSave =
    !!biller && valid && (!spec.nameCheck || found !== null || check?.kind === "test-number")

  const reset = () => {
    setCheck(null)
    setProblem(null)
  }

  async function nameCheck() {
    if (!biller || !valid) return
    setBusy("checking")
    reset()
    const r = await api
      .nameCheck({ serviceId: biller, number, ...(variant ? { variant } : {}) })
      .catch(() => null)
    setBusy(null)
    if (!r) return setProblem("name-check-unavailable")
    if (r.kind === "condition") return setProblem(r.id)
    setCheck(r)
  }

  async function save() {
    if (!biller || !canSave) return
    setBusy("saving")
    setProblem(null)
    const r = await api
      .saveBill({
        label: t(`payment.label.${kind}`),
        kind,
        serviceId: biller,
        number,
        variant,
        verifiedName: found?.name ?? null,
      })
      .catch(() => null)
    setBusy(null)
    if (!r) return setProblem("name-not-found")
    await qc.invalidateQueries({ queryKey: keys.savedBills })
    onSaved({
      id: r.bill.id,
      label: r.bill.label,
      kind: r.bill.kind,
      serviceId: r.bill.serviceId,
      numberLast4: r.bill.number.slice(-4),
      verifiedName: r.bill.verifiedName,
    })
  }

  return (
    <div className="mt-4 flex flex-col gap-4 rounded-lg bg-paper p-4 sm:p-5">
      <fieldset className="flex flex-col gap-2">
        <legend className="label mb-1.5 text-mute">{t("connect.add.kind")}</legend>
        <div className="flex flex-wrap gap-2">
          {KINDS.map((k) => (
            <Pick
              key={k}
              on={kind === k}
              onClick={() => {
                setKind(k)
                setBiller(null)
                reset()
              }}
            >
              {t(`kind.${k}`)}
            </Pick>
          ))}
        </div>
      </fieldset>

      <label className="flex flex-col gap-1.5">
        <span className="label text-mute">{t("connect.add.number")}</span>
        <input
          inputMode="numeric"
          autoComplete="off"
          value={number}
          onChange={(e) => {
            // spaces, dashes and +234 come out before the length is capped (a maxLength cut the paste first)
            const n =
              spec.numberKind === "phone"
                ? nigerianPhone(e.target.value)
                : fieldDigits(e.target.value, spec.digits[1])
            setNumber(n)
            reset()
            if (spec.numberFirst && !biller && n.length >= 4) {
              const net = networkFor(n)
              if (net) setBiller(kind === "data" ? `${net}-data` : net)
            }
          }}
          className="h-12 w-full rounded-md border border-input bg-card px-4 font-mono text-[16px] outline-none focus:border-ink focus:ring-3 focus:ring-ink/15"
        />
      </label>
      <ul className="flex flex-wrap gap-2">
        {spec.tests.slice(0, 2).map((tn) => (
          <li key={tn.number}>
            <button
              type="button"
              onClick={() => {
                setNumber(tn.number)
                if (tn.meterType) setMeterType(tn.meterType)
                if (!biller && services[0]) setBiller(services[0].serviceId)
                reset()
              }}
              className="rounded-full border border-dashed border-input px-3 py-1.5 text-left text-body-sm hover:bg-card"
            >
              <span className="font-mono">{tn.number}</span>
              <span className="text-mute"> · {t(tn.line)}</span>
            </button>
          </li>
        ))}
      </ul>

      <div className="flex flex-col gap-2">
        <Label>{t("connect.add.biller")}</Label>
        <div className="flex flex-wrap gap-2">
          {services.map((s) => (
            <button
              key={s.serviceId}
              type="button"
              aria-pressed={biller === s.serviceId}
              disabled={!s.up}
              onClick={() => {
                setBiller(s.serviceId)
                reset()
              }}
              className={cn(
                "inline-flex h-10 items-center gap-2 rounded-full pr-3.5 pl-1.5 text-[14px] font-semibold transition-colors disabled:opacity-50",
                biller === s.serviceId ? "bg-ink text-on-ink" : "bg-card text-ink ring-1 ring-rule",
              )}
            >
              <BillerLogo serviceId={s.serviceId} size="size-7" />
              {billerName(s.serviceId)}
            </button>
          ))}
        </div>
      </div>

      {spec.meterType ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="label mb-1.5 text-mute">{t("connect.add.meterType")}</legend>
          <div className="flex gap-2">
            {(["prepaid", "postpaid"] as const).map((m) => (
              <Pick
                key={m}
                on={meterType === m}
                onClick={() => {
                  setMeterType(m)
                  reset()
                }}
              >
                {t(`pay.number.${m}`)}
              </Pick>
            ))}
          </div>
        </fieldset>
      ) : null}

      {found ? (
        <p className="flex items-center gap-2 rounded-md bg-card px-4 py-3 text-[15px] font-semibold ring-1 ring-rule">
          <BadgeCheck className="size-4 shrink-0 text-delivered" aria-hidden />
          {t("connect.add.isThis", { name: found.name })}
        </p>
      ) : !spec.nameCheck && valid && biller ? (
        <p className="text-body-sm text-mute">{t("connect.add.noCheck")}</p>
      ) : null}
      {problem ? <ConditionLine id={problem} field /> : null}

      <div className="flex flex-wrap items-center gap-3">
        {spec.nameCheck && !found && check?.kind !== "test-number" ? (
          <Button
            size="md"
            onClick={nameCheck}
            disabled={!biller || !valid || busy !== null}
            busy={busy === "checking"}
          >
            {t("connect.add.check")}
          </Button>
        ) : (
          <Button
            size="md"
            onClick={save}
            disabled={!canSave || busy !== null}
            busy={busy === "saving"}
          >
            {t("connect.add.save")}
          </Button>
        )}
        {onCancel ? (
          <Button variant="plain" size="sm" onClick={onCancel} disabled={busy !== null}>
            {t("connect.add.cancel")}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
