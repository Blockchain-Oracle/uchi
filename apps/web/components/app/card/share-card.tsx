"use client"
import { useQueryClient } from "@tanstack/react-query"
import type { CardShareView, CardView } from "@uchi/api"
import { CARD_SHARE_LIMITS } from "@uchi/config"
import { t } from "@uchi/i18n"
import { Smartphone, Users } from "lucide-react"
import { useState } from "react"
import { LinkShare } from "@/components/app/links/share"
import { Button } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { field } from "@/components/ui/field"
import { Panel, SectionHead } from "@/components/ui/panel"
import { Sheet } from "@/components/ui/sheet"
import { periodWord, shortDate } from "@/lib/app/card"
import { api, keys } from "@/lib/app/client"
import { usd } from "@/lib/app/format"
import { useLinkUrl } from "@/lib/app/link-url"

/**
 * Someone at home (flows/card.md § A card for someone at home): share the card by a private link, see whose phone
 * holds it, make a new link (the old phone stops) or stop sharing. The link is shown once, when it is made.
 */
export function ShareCard({ c, share }: { c: CardView; share: CardShareView | null }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [stopping, setStopping] = useState(false)
  const active = share && share.state !== "ended" ? share : null

  async function stop() {
    setStopping(true)
    await api.cardShareStop(c.id).catch(() => null)
    await qc.invalidateQueries({ queryKey: keys.card(c.id) })
    setStopping(false)
  }

  return (
    <section aria-labelledby="share" className="flex flex-col gap-3">
      <SectionHead id="share" title={t("card.share.title")} />
      <Panel className="flex flex-col gap-4">
        {active ? (
          <div className="flex items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-butter text-ink">
              <Smartphone className="size-5" aria-hidden />
            </span>
            <p className="min-w-0 font-semibold">
              {active.state === "held"
                ? t("card.share.held", {
                    name: active.name,
                    date: shortDate(active.claimedAt ?? active.createdAt),
                  })
                : t("card.share.sent", { name: active.name })}
            </p>
          </div>
        ) : (
          <>
            <p className="text-body-sm text-mute">{t("card.share.body")}</p>
            {share ? (
              <p className="text-body-sm">
                {t("card.share.ended", {
                  name: share.name,
                  date: shortDate(share.endedAt ?? share.createdAt),
                })}
              </p>
            ) : null}
          </>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant={active ? "secondary" : "primary"} onClick={() => setOpen(true)}>
            <Users className="size-4" aria-hidden />
            {active ? t("card.share.new") : t("card.share.cta")}
          </Button>
          {active ? (
            <Button
              variant="quiet"
              onClick={() => void stop()}
              busy={stopping}
              aria-busy={stopping}
            >
              {t("card.share.stop")}
            </Button>
          ) : null}
        </div>
      </Panel>
      <ShareSheet
        key={open ? "open" : "closed"}
        open={open}
        onClose={() => setOpen(false)}
        c={c}
        last={share}
      />
    </section>
  )
}

function ShareSheet({
  open,
  onClose,
  c,
  last,
}: {
  open: boolean
  onClose: () => void
  c: CardView
  last: CardShareView | null
}) {
  const qc = useQueryClient()
  const [name, setName] = useState(last?.name ?? "")
  const [sharer, setSharer] = useState(last?.sharerName ?? "")
  const [busy, setBusy] = useState(false)
  const [stop, setStop] = useState<string | null>(null)
  const [made, setMade] = useState<{ code: string; name: string; sharer: string } | null>(null)

  async function make(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setStop(null)
    const r = await api.cardShare(c.id, name.trim(), sharer.trim()).catch(() => null)
    setBusy(false)
    if (r?.kind === "shared") {
      setMade({ code: r.code, name: r.share.name, sharer: r.share.sharerName })
      await qc.invalidateQueries({ queryKey: keys.card(c.id) })
      return
    }
    setStop(r?.kind === "condition" ? r.id : "system")
  }

  return (
    <Sheet open={open} onClose={onClose} title={t("card.share.cta")} locked={busy}>
      <div className="flex flex-col gap-5">
        {made ? (
          <Made c={c} {...made} onDone={onClose} />
        ) : (
          <form onSubmit={(e) => void make(e)} className="flex flex-col gap-5">
            <label className="flex flex-col gap-1.5">
              <span className="text-[14px] font-semibold">{t("card.share.name")}</span>
              <input
                className={field}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("card.share.namePlaceholder")}
                maxLength={CARD_SHARE_LIMITS.nameMax}
                autoComplete="off"
                required
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[14px] font-semibold">{t("card.share.you")}</span>
              <input
                className={field}
                value={sharer}
                onChange={(e) => setSharer(e.target.value)}
                placeholder={t("card.share.youPlaceholder")}
                maxLength={CARD_SHARE_LIMITS.nameMax}
                autoComplete="given-name"
                required
              />
            </label>
            <p className="text-body-sm text-mute">{t("card.share.readback")}</p>
            {stop ? (
              stop === "system" ? (
                <p role="status" className="text-body-sm">
                  {t("system.error.title")}
                </p>
              ) : (
                <ConditionLine id={stop} />
              )
            ) : null}
            <Button
              type="submit"
              size="lg"
              busy={busy}
              aria-busy={busy}
              disabled={!name.trim() || !sharer.trim()}
            >
              {t("card.share.make")}
            </Button>
          </form>
        )}
      </div>
    </Sheet>
  )
}

/** The link, shown this once: QR, address, WhatsApp first. */
function Made({
  c,
  code,
  name,
  sharer,
  onDone,
}: {
  c: CardView
  code: string
  name: string
  sharer: string
  onDone: () => void
}) {
  const url = useLinkUrl(code, "c")
  return (
    <div className="flex flex-col gap-4">
      <LinkShare
        url={url}
        title={t("card.share.cta")}
        text={t("card.share.text", { sharer })}
        money={usd(c.onePurchase ? c.most : c.cap)}
        line={t("card.share.line", { name, period: periodWord(c.period) })}
        file="uchi-card-link.png"
      />
      <p className="text-body-sm text-mute">{t("card.share.once")}</p>
      <Button variant="secondary" onClick={onDone}>
        {t("card.share.done")}
      </Button>
    </div>
  )
}
