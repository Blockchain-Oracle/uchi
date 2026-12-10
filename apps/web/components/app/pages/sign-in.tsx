"use client"
import { useQueryClient } from "@tanstack/react-query"
import { STARTER_USD } from "@uchi/config"
import { t } from "@uchi/i18n"
import { ArrowRight, Fingerprint, ShieldCheck, Zap } from "lucide-react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useEffect, useState } from "react"
import { CardFace } from "@/components/app/card-teaser"
import { useMe } from "@/components/app/providers"
import { LogoDisc } from "@/components/coin"
import { Button } from "@/components/ui/button"
import { useHref } from "@/lib/app/base"
import { keys } from "@/lib/app/client"
import { usd } from "@/lib/app/format"
import { passkeysWork, signIn, useMethodName } from "@/lib/app/passkey"
import { BILLER_LOGO } from "@/lib/biller-logos"

const SIDE_LOGOS = [
  BILLER_LOGO.mtn,
  BILLER_LOGO.airtel,
  BILLER_LOGO.glo,
  BILLER_LOGO["ikeja-electric"],
  BILLER_LOGO.dstv,
  BILLER_LOGO.waec,
]

/**
 * Sign in with the passkey; back to where the person was going (`?next=`), on this app only. Two columns from 1024 px:
 * the ways in on paper, what Uchi does on ink (the bills and the card, side by side).
 */
export function SignIn({ starter }: { starter: boolean }) {
  const href = useHref()
  const router = useRouter()
  const qc = useQueryClient()
  const me = useMe().data
  const params = useSearchParams()
  const raw = params?.get("next") ?? "/"
  const next = raw.startsWith("/") && !raw.startsWith("//") ? raw : "/"
  const [phase, setPhase] = useState<"idle" | "waiting">("idle")
  const [note, setNote] = useState<string | null>(null)
  const [works, setWorks] = useState(true)
  const method = useMethodName()

  useEffect(() => setWorks(passkeysWork()), [])
  useEffect(() => {
    if (me?.signedIn) router.replace(href(next))
  }, [me, router, href, next])

  return (
    <div
      data-wide
      className="grid w-full gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-5"
    >
      <section className="flex flex-col justify-center gap-4 py-2 lg:px-6 lg:py-10 xl:px-12">
        <div>
          <h1 className="font-display text-page-title text-balance">{t("signin.title")}</h1>
          <p className="mt-2 max-w-md text-body-md text-mute text-pretty">{t("signin.lead")}</p>
        </div>

        <div className="rounded-xl border border-rule bg-card p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-full bg-wash">
              <Fingerprint className="size-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="font-semibold">{t("signin.passkey.title")}</h2>
              <p className="mt-0.5 text-body-sm text-mute">{t("signin.body", { method })}</p>
            </div>
          </div>
          {works ? (
            <Button
              size="lg"
              className="mt-4 w-full"
              busy={phase === "waiting"}
              disabled={phase === "waiting"}
              onClick={async () => {
                setNote(null)
                setPhase("waiting")
                const r = await signIn()
                setPhase("idle")
                if (r.ok) {
                  qc.setQueryData(keys.me, r.value)
                  void qc.invalidateQueries({ queryKey: keys.payments })
                  router.replace(href(next))
                } else
                  setNote(
                    r.reason === "cancelled"
                      ? t("signin.cancelled")
                      : r.reason === "unsupported"
                        ? t("signin.unsupportedHelp")
                        : t("signin.failed"),
                  )
              }}
            >
              {phase === "waiting"
                ? t("signin.waiting", { method })
                : t("signin.button", { method })}
            </Button>
          ) : (
            <p className="mt-4 rounded-md bg-warning-surface px-3.5 py-3 text-body-sm text-warning">
              {t("signin.unsupportedHelp")}
            </p>
          )}
          {note ? (
            <p role="status" className="mt-3 text-center text-body-sm text-mute">
              {note}
            </p>
          ) : null}
        </div>

        <Link
          href={href("/pay")}
          className="group flex items-center gap-3 rounded-xl border border-rule bg-card p-4 transition-[translate,box-shadow,border-color] hover:-translate-y-0.5 hover:border-ink/20 hover:shadow-lift sm:p-5"
        >
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-butter">
            <Zap className="size-5" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{t("signin.noAccount")}</span>
            <span className="mt-0.5 block text-body-sm text-mute">
              {starter ? t("signin.starter", { usd: usd(STARTER_USD) }) : t("signin.make")}
            </span>
          </span>
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-wash transition-colors group-hover:bg-ink group-hover:text-on-ink">
            <ArrowRight className="size-4" aria-hidden />
          </span>
        </Link>
      </section>

      <aside className="relative flex flex-col overflow-hidden rounded-xl bg-ink p-6 text-on-ink sm:p-8 lg:min-h-[560px] lg:p-10">
        <span className="glow" />
        <p className="label relative text-on-ink/55">{t("signin.side.label")}</p>
        <div className="relative mt-8 lg:mt-auto lg:pt-12">
          <p className="font-display text-[34px] leading-[1.02] font-semibold tracking-[-0.045em] sm:text-[44px]">
            {t("signin.side.titleStart")}
            <br />
            <span className="text-on-ink/45">{t("signin.side.titleEnd")}</span>
          </p>
          <span className="mt-6 flex items-center -space-x-2">
            {SIDE_LOGOS.map((src) => (
              <LogoDisc key={src} src={src} className="size-10 ring-2 ring-ink" />
            ))}
          </span>
          <ul className="mt-6 flex flex-col gap-2.5 text-body-sm text-on-ink/75">
            <li className="flex gap-2.5">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-live" aria-hidden />
              {t("signin.side.bills")}
            </li>
            <li className="flex gap-2.5">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-live" aria-hidden />
              {t("signin.side.card")}
            </li>
          </ul>
        </div>
        <div className="relative mt-8 w-full max-w-[300px] rotate-[-4deg] self-end lg:mt-10">
          <CardFace className="ring-1 ring-white/10" />
        </div>
      </aside>
    </div>
  )
}
