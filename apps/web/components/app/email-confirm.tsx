"use client"
import { t } from "@uchi/i18n"
import { BadgeCheck, MailX } from "lucide-react"
import { useState } from "react"
import { Button, ButtonLink } from "@/components/ui/button"
import { Panel } from "@/components/ui/panel"
import { useHref } from "@/lib/app/base"
import { api } from "@/lib/app/client"

type State = "ask" | "done" | "gone"

/**
 * The page an email's link opens: the address and one button, so a mail scanner that opens links confirms or stops
 * nothing (D-S04-11). `what` is a confirmation or a stop.
 */
export function EmailAction({
  what,
  address,
  already,
  secret,
  sig,
}: {
  what: "confirm" | "stop"
  address: string | null
  already: boolean
  secret: string
  sig?: string
}) {
  const href = useHref()
  const [state, setState] = useState<State>(!address ? "gone" : already ? "done" : "ask")
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setBusy(true)
    try {
      if (what === "confirm") await api.confirmEmail(secret)
      else await api.stopEmail(secret, sig ?? "")
      setState("done")
    } catch {
      setState("gone")
    } finally {
      setBusy(false)
    }
  }
  const a = address ?? ""
  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-5 pt-6">
      <Panel className="flex flex-col gap-4">
        {state === "gone" ? (
          <>
            <MailX className="size-7 text-mute" aria-hidden />
            <h1 className="font-display text-[26px] font-semibold tracking-[-0.03em]">
              {t("email.confirm.page.gone")}
            </h1>
          </>
        ) : state === "done" ? (
          <>
            <BadgeCheck className="size-7 text-delivered" aria-hidden />
            <h1 className="break-words font-display text-[26px] font-semibold tracking-[-0.03em]">
              {what === "confirm"
                ? t("email.confirm.page.done", { address: a })
                : t("email.stop.page.done", { address: a })}
            </h1>
          </>
        ) : (
          <>
            <h1 className="break-words font-display text-[26px] font-semibold tracking-[-0.03em]">
              {what === "confirm"
                ? t("email.confirm.page.title", { address: a })
                : t("email.stop.page.title", { address: a })}
            </h1>
            {what === "confirm" ? (
              <p className="text-[15px] text-body">{t("email.confirm.page.body")}</p>
            ) : null}
            <Button size="lg" className="w-full" busy={busy} onClick={() => void go()}>
              {what === "confirm" ? t("email.confirm.cta") : t("email.foot.stop")}
            </Button>
          </>
        )}
      </Panel>
      {state !== "ask" ? (
        <ButtonLink href={href("/")} variant="quiet" className="w-fit">
          {t("email.confirm.page.home")}
        </ButtonLink>
      ) : null}
    </div>
  )
}
