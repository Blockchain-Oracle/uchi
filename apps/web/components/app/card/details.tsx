"use client"
import { startAuthentication } from "@simplewebauthn/browser"
import { t } from "@uchi/i18n"
import type { CardEmbed } from "lithic-embed"
import { Eye, EyeOff } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { DetailsLoad } from "@/lib/app/card"
import { api } from "@/lib/app/client"
import { useMethodName } from "@/lib/app/passkey"

const SHOWN_S = 60

type Phase = "hidden" | "asking" | "loading" | "shown" | "failed"

/**
 * Show details (D-S03-9): a fresh Face ID, then the card issuer's own frames show the number, the date and the code.
 * The number goes from the issuer to its frames; this page never holds it. Hidden again after 60 s.
 */
export function CardDetails({
  cardId,
  lead,
  load,
}: {
  cardId: string
  lead?: ReactNode
  /** A shared card's holder: the session comes from their own route, with no Face ID (they have no account). */
  load?: DetailsLoad
}) {
  const method = useMethodName()
  const [phase, setPhase] = useState<Phase>("hidden")
  const [left, setLeft] = useState(SHOWN_S)
  const pan = useRef<HTMLDivElement>(null)
  const exp = useRef<HTMLDivElement>(null)
  const expYear = useRef<HTMLDivElement>(null)
  const cvv = useRef<HTMLDivElement>(null)
  const embed = useRef<CardEmbed | null>(null)
  // each Show gets a number; Hide (or a newer Show) moves it on, so a Show still waiting on the issuer can't reopen
  // the box after it was hidden
  const run = useRef(0)

  const hide = async () => {
    run.current++
    const e = embed.current
    embed.current = null
    setPhase("hidden")
    await e?.unmount().catch(() => undefined)
  }

  useEffect(() => {
    if (phase !== "shown") return
    setLeft(SHOWN_S)
    const started = Date.now()
    const tick = setInterval(() => {
      const s = SHOWN_S - Math.floor((Date.now() - started) / 1000)
      setLeft(Math.max(0, s))
      if (s <= 0) void hide()
    }, 1000)
    return () => clearInterval(tick)
  }, [phase])

  // leaving the page takes the frames with it
  useEffect(() => () => void embed.current?.unmount().catch(() => undefined), [])

  async function show() {
    const mine = ++run.current
    const stale = () => run.current !== mine
    setPhase(load ? "loading" : "asking")
    try {
      const r = load
        ? await load()
        : await (async () => {
            const { challengeId, options } = await api.cardDetailsChallenge()
            const response = await startAuthentication({ optionsJSON: options as never })
            return api.cardDetails(cardId, challengeId, response)
          })()
      if (stale()) return
      if (r.kind !== "session") return setPhase("failed")
      setPhase("loading")
      const { default: LithicEmbed } = await import("lithic-embed")
      if (stale()) return
      const card = new LithicEmbed(r.env).card(r.session)
      embed.current = card
      if (!pan.current || !exp.current || !expYear.current || !cvv.current)
        return setPhase("failed")
      await card.mount({
        pan: { element: pan.current },
        expMonth: { element: exp.current },
        expYear: { element: expYear.current },
        cvv: { element: cvv.current },
      })
      await card.toggleMasking()
      if (stale()) {
        // hidden while the frames were loading: Hide took them away already, or takes these now
        await card.unmount().catch(() => undefined)
        return
      }
      setPhase("shown")
    } catch {
      if (stale()) return
      await embed.current?.unmount().catch(() => undefined)
      embed.current = null
      setPhase((p) => (p === "asking" ? "hidden" : "failed"))
    }
  }

  const open = phase === "loading" || phase === "shown"
  return (
    <div className="flex flex-col gap-3">
      {/* the card's own actions share one row of equal buttons (Freeze leads) */}
      <div className={lead ? "grid grid-cols-2 gap-2 *:w-full" : "grid gap-2 *:w-full"}>
        {lead}
        {open ? (
          <Button variant="secondary" onClick={() => void hide()}>
            <EyeOff className="size-4" aria-hidden />
            {t("card.details.hide")}
          </Button>
        ) : (
          <Button
            variant="secondary"
            onClick={() => void show()}
            busy={phase === "asking"}
            aria-busy={phase === "asking"}
            aria-label={load ? undefined : `${t("card.details.show")} · ${method}`}
          >
            <Eye className="size-4" aria-hidden />
            {t("card.details.show")}
          </Button>
        )}
      </div>
      {/* the issuer's frames mount here; kept in the page (hidden) so they have somewhere to go */}
      {/* the number gets a whole row: its frame is as wide as its box, and 16 digits need ~190 px */}
      <div
        className={
          open ? "flex flex-col gap-4 rounded-lg border border-rule bg-card p-4" : "hidden"
        }
      >
        <div className="flex flex-col gap-1">
          <span className="label text-mute">{t("card.details.number")}</span>
          <div ref={pan} className="h-7 w-full font-mono text-[16px] text-ink" />
        </div>
        <div className="flex flex-wrap gap-x-8 gap-y-4">
          <div className="flex flex-col gap-1">
            <span className="label text-mute">{t("card.details.expiry")}</span>
            <div className="flex h-7 items-center gap-0.5 font-mono text-[16px] text-ink">
              <div ref={exp} className="h-7 w-7" />
              <span aria-hidden>/</span>
              <div ref={expYear} className="h-7 w-12" />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <span className="label text-mute">{t("card.details.cvv")}</span>
            <div ref={cvv} className="h-7 w-12 font-mono text-[16px] text-ink" />
          </div>
        </div>
      </div>
      {phase === "loading" ? (
        <p className="text-body-sm text-mute">{t("card.details.loading")}</p>
      ) : null}
      {phase === "shown" ? (
        <p className="text-body-sm text-mute">{t("card.details.hint", { s: String(left) })}</p>
      ) : null}
      {phase === "failed" ? (
        <p role="status" className="flex flex-wrap items-center gap-3 text-body-sm">
          {t("card.details.failed")}
          <Button variant="plain" size="sm" onClick={() => void show()}>
            {t("decline.fix.aevum-late")}
          </Button>
        </p>
      ) : null}
    </div>
  )
}
