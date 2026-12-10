"use client"
import { useQueryClient } from "@tanstack/react-query"
import { t } from "@uchi/i18n"
import { Bell } from "lucide-react"
import { useEffect, useState } from "react"
import { useMe } from "@/components/app/providers"
import { Button } from "@/components/ui/button"
import { Panel } from "@/components/ui/panel"
import { api, keys } from "@/lib/app/client"
import { pushIsOn, turnOnPush, usePushSupport } from "@/lib/app/push"

/**
 * The one offer of notifications (acceptance/S06.md D-S06-15): after the first delivered payment or the first card
 * purchase, never on arrival. Either answer is remembered, so it isn't asked again; Settings keeps the switch.
 */
export function PushOffer({ what }: { what: "delivery" | "purchase" }) {
  const me = useMe().data
  const qc = useQueryClient()
  const support = usePushSupport()
  const [here, setHere] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  useEffect(() => {
    void pushIsOn().then(setHere)
  }, [])
  if (!me?.signedIn || me.pushAsked || here !== false) return done ? <Note text={done} /> : null
  if (support === "unsupported" || support === "denied") return null
  async function answer(on: boolean) {
    setBusy(true)
    const r = on ? await turnOnPush() : "off"
    await api.pushAsked().catch(() => undefined)
    setBusy(false)
    setDone(r === "on" ? t("push.offer.on") : on ? t("push.offer.later") : null)
    await qc.invalidateQueries({ queryKey: keys.me })
  }
  return (
    <Panel className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-butter">
          <Bell className="size-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="text-[16px] font-semibold">{t(`push.offer.title.${what}`)}</p>
          <p className="text-body-sm text-pretty text-mute">
            {support === "needs-home-screen" ? t("push.offer.iphone") : t("push.offer.line")}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {support === "ok" ? (
          <Button busy={busy} onClick={() => void answer(true)}>
            {t("push.offer.yes")}
          </Button>
        ) : null}
        <Button variant="quiet" disabled={busy} onClick={() => void answer(false)}>
          {t("push.offer.no")}
        </Button>
      </div>
    </Panel>
  )
}

function Note({ text }: { text: string }) {
  return (
    <p role="status" className="text-body-sm text-mute">
      {text}
    </p>
  )
}
