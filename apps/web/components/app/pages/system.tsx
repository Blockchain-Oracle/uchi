"use client"
import { t } from "@uchi/i18n"
import { RotateCcw } from "lucide-react"
import { UchiMark } from "@/components/uchi-mark"
import { Button, ButtonLink } from "@/components/ui/button"

function Frame({ code, children }: { code: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-[520px] flex-col items-center px-4 py-14 text-center md:py-24">
      <div className="flex w-full flex-col items-center rounded-xl border border-rule bg-card px-6 py-10 sm:px-10">
        <UchiMark className="size-12" />
        <p className="label mt-6 text-mute">{code}</p>
        {children}
      </div>
    </div>
  )
}

/** A page that doesn't exist: say so, and the two ways on. */
export function Missing({ home, pay }: { home: string; pay: string }) {
  return (
    <Frame code="404">
      <h1 className="mt-2 font-display text-page-title text-balance">{t("system.404.title")}</h1>
      <div className="mt-7 flex flex-wrap justify-center gap-3">
        <ButtonLink href={pay}>{t("system.404.pay")}</ButtonLink>
        <ButtonLink href={home} variant="secondary">
          {t("system.404.home")}
        </ButtonLink>
      </div>
    </Frame>
  )
}

/** Something threw while drawing the page: nothing was sent, and trying again redraws it. */
export function Broke({ retry }: { retry: () => void }) {
  return (
    <Frame code="500">
      <h1 className="mt-2 font-display text-page-title text-balance">{t("system.error.title")}</h1>
      <p className="mt-2 text-body-md text-mute">{t("system.error.body")}</p>
      <Button className="mt-7" onClick={retry}>
        <RotateCcw className="size-4" aria-hidden />
        {t("system.error.retry")}
      </Button>
    </Frame>
  )
}
