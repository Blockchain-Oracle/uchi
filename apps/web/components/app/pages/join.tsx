"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { t } from "@uchi/i18n"
import { Fingerprint } from "lucide-react"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { Identicon } from "@/components/app/identicon"
import { useMe } from "@/components/app/providers"
import { Button } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { Label, Panel, StatusLine } from "@/components/ui/panel"
import { useHref } from "@/lib/app/base"
import { api, type Condition, keys } from "@/lib/app/client"
import { shortAddress } from "@/lib/app/format"
import { joinAccount, useMethodName } from "@/lib/app/passkey"

/**
 * The new device (acceptance/S06.md D-S06-11): make a passkey for the account that showed the QR, then wait, with the
 * match code on screen, until that device adds it on Aevum; then this one is signed in.
 */
export function JoinPage({
  code,
  landing,
}: {
  code: string
  landing: { address: string; name: string | null; expiresAt: string } | null
}) {
  const me = useMe().data
  const href = useHref()
  const router = useRouter()
  const qc = useQueryClient()
  const method = useMethodName(true)
  const [match, setMatch] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<Condition | { kind: "text"; text: string } | null>(null)
  const claim = useQuery({
    queryKey: ["join-claim", code],
    queryFn: async () => {
      const r = await api.joinClaim()
      if (r.kind === "signed-in") {
        await qc.invalidateQueries({ queryKey: keys.me })
        router.push(href("/"))
      }
      return r
    },
    enabled: match !== null,
    refetchInterval: (q) => (q.state.data?.kind === "waiting" || !q.state.data ? 2_000 : false),
  })

  async function make() {
    setBusy(true)
    setNote(null)
    const out = await joinAccount(code)
    setBusy(false)
    if (!out.ok) {
      setNote({
        kind: "text",
        text:
          out.reason === "cancelled"
            ? t("join.cancelled")
            : out.reason === "unsupported"
              ? t("join.unsupported")
              : t("join.failed"),
      })
      return
    }
    const v = out.value
    if (v.kind === "joined") setMatch(v.match)
    else if (v.kind === "condition") setNote(v)
    else setNote({ kind: "text", text: t("join.failed") })
  }

  if (!landing)
    return (
      <Panel className="mx-auto mt-6 flex max-w-md flex-col gap-3 text-center">
        <p className="font-display text-[22px] font-semibold tracking-[-0.03em]">
          {t("join.goneTitle")}
        </p>
        <ConditionLine id="device-join-expired" className="justify-center" />
      </Panel>
    )

  const who = landing.name ?? shortAddress(landing.address)
  const state = claim.data
  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-5 pt-4">
      <Panel className="flex flex-col items-center gap-4 text-center">
        <Identicon address={landing.address} className="size-16" />
        <div>
          <Label>{t("join.kicker")}</Label>
          <h1 className="mt-1 font-display text-page-title text-balance">
            {t("join.title", { who })}
          </h1>
          <p className="digits mt-1 text-body-sm text-mute">{shortAddress(landing.address)}</p>
        </div>
        {match === null ? (
          <>
            <p className="text-body-md text-pretty text-mute">{t("join.line")}</p>
            {me?.signedIn ? (
              <p className="rounded-lg bg-butter px-4 py-3 text-body-sm text-pretty">
                {t("join.signedIn")}
              </p>
            ) : null}
            {note ? (
              note.kind === "condition" ? (
                <ConditionLine id={note.id} values={note.values} />
              ) : (
                <p role="status" className="text-body-sm">
                  {note.text}
                </p>
              )
            ) : null}
            <Button size="lg" className="w-full" busy={busy} onClick={() => void make()}>
              <Fingerprint className="size-5" aria-hidden />
              {t("join.cta", { method })}
            </Button>
          </>
        ) : state?.kind === "gone" || (state?.kind === "waiting" && state.state === "cancelled") ? (
          <ConditionLine id="device-join-expired" />
        ) : (
          <>
            <div className="flex w-full flex-col items-center gap-1 rounded-lg bg-paper p-5">
              <Label>{t("settings.devices.match")}</Label>
              <p className="digits font-display text-[44px] font-semibold tracking-[0.2em]">
                {match}
              </p>
            </div>
            <p className="text-body-md text-pretty">{t("join.waitLine", { match })}</p>
            <StatusLine>
              {state?.kind === "waiting" && state.state === "adding"
                ? t("join.adding")
                : t("join.waiting")}
            </StatusLine>
          </>
        )}
      </Panel>
    </div>
  )
}
