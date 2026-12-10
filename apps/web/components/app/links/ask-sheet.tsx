"use client"
import type { LinkView } from "@uchi/api"
import { LINK_LIMITS } from "@uchi/config"
import { t } from "@uchi/i18n"
import { useEffect, useState } from "react"
import { billerName } from "@/components/ui/biller"
import { Button, ButtonLink } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { Sheet } from "@/components/ui/sheet"
import { useHref } from "@/lib/app/base"
import { api, type BillAskBody } from "@/lib/app/client"
import { naira, usd } from "@/lib/app/format"
import { useLinkUrl } from "@/lib/app/link-url"
import { BillCard, left, TimeChip } from "./bill-card"
import { LinkShare } from "./share"

const NAME_KEY = "uchi.askedBy"

/**
 * Ask someone to pay (product-fidelity/flows/pay-link.md "Making a link"): the bill as it was checked, who is asking
 * and a note, then the link to share. Works signed out: this browser owns the link until it signs in.
 */
export function AskSheet({
  open,
  onClose,
  ask,
  name,
  usdNow,
  signedIn,
  savedBillId,
}: {
  open: boolean
  onClose: () => void
  ask: BillAskBody
  /** The name the biller gave (the asker sees it whole). */
  name: string | null
  /** Today's price in dollars, as review showed it. */
  usdNow: string | null
  signedIn: boolean
  savedBillId?: string
}) {
  const [askedBy, setAskedBy] = useState("")
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ id: string; values: Record<string, string> } | null>(
    null,
  )
  const [made, setMade] = useState<LinkView | null>(null)

  useEffect(() => {
    if (!open) return
    setMade(null)
    setProblem(null)
    setAskedBy((v) => v || localStorage.getItem(NAME_KEY) || "")
  }, [open])

  async function make() {
    const who = askedBy.trim()
    if (!who) {
      setProblem({ id: "asked-by-missing", values: {} })
      return
    }
    setBusy(true)
    setProblem(null)
    try {
      localStorage.setItem(NAME_KEY, who)
      const r = await api.makeLink({
        ask,
        askedBy: who,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(savedBillId ? { savedBillId } : {}),
      })
      if (r.kind === "made") setMade(r.link)
      else setProblem({ id: r.id, values: r.values })
    } catch {
      setProblem({ id: "rate-unavailable", values: {} })
    } finally {
      setBusy(false)
    }
  }

  const kobo = ask.kobo ?? made?.bill.kobo ?? null
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={made ? t("link.made.title") : t("link.ask.title")}
      locked={busy}
    >
      {made ? (
        <Made link={made} signedIn={signedIn} usdNow={usdNow} />
      ) : (
        <div className="flex flex-col gap-5">
          <BillCard
            serviceId={ask.serviceId}
            kind={ask.kind}
            name={name}
            last4={ask.number.slice(-4)}
            label={t("link.theyPay")}
            money={usdNow ? `≈ ${usd(usdNow)}` : kobo ? naira(kobo) : "—"}
            under={
              <>
                {kobo && usdNow ? `${naira(kobo)} · ` : ""}
                {t("link.theyPay.note")}
              </>
            }
          />
          <label className="flex flex-col gap-1.5">
            <span className="flex items-baseline justify-between gap-3 text-[14px] font-semibold">
              {t("link.askedBy")}
              <span className="font-normal text-mute">{t("link.askedBy.help")}</span>
            </span>
            <input
              value={askedBy}
              onChange={(e) => setAskedBy(e.target.value)}
              maxLength={LINK_LIMITS.askedByMax}
              aria-label={t("link.askedBy")}
              autoComplete="given-name"
              className="h-14 rounded-2xl border border-input bg-card px-4 text-[16px] outline-none focus:border-ink focus:ring-3 focus:ring-ink/15"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="flex items-baseline justify-between gap-3 text-[14px] font-semibold">
              <span>
                {t("link.note")}{" "}
                <span className="font-normal text-mute">({t("link.note.optional")})</span>
              </span>
              <span className="digits text-[12px] font-normal text-mute">
                {note.length}/{LINK_LIMITS.noteMax}
              </span>
            </span>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={LINK_LIMITS.noteMax}
              aria-label={t("link.note")}
              placeholder={t("link.note.placeholder")}
              className="h-14 rounded-2xl border border-input bg-card px-4 text-[16px] outline-none placeholder:text-mute/70 focus:border-ink focus:ring-3 focus:ring-ink/15"
            />
          </label>
          {problem ? (
            <ConditionLine
              id={problem.id}
              values={problem.values}
              field={problem.id === "asked-by-missing"}
            />
          ) : null}
          <Button size="lg" className="w-full" busy={busy} onClick={() => void make()}>
            {t("link.make")}
          </Button>
        </div>
      )}
    </Sheet>
  )
}

/** The made link: QR, address, share; then where to follow it. */
function Made({
  link,
  signedIn,
  usdNow,
}: {
  link: LinkView
  signedIn: boolean
  usdNow: string | null
}) {
  const href = useHref()
  const url = useLinkUrl(link.id)
  const biller = billerName(link.bill.serviceId)
  const money = naira(link.bill.kobo)
  const name = link.bill.nameMasked ? ` · ${link.bill.nameMasked}` : ""
  return (
    <div className="flex flex-col gap-4">
      <LinkShare
        url={url}
        title={t("link.ask.title")}
        text={t("link.share.text", { biller, naira: money, name })}
        money={usdNow ? `≈ ${usd(usdNow)}` : money}
        line={`${usdNow ? `${money} · ` : ""}${biller} · •••• ${link.bill.numberLast4}`}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-mute">
        <span>{t("link.open72")}</span>
        <TimeChip>{t("p.left", { left: left(Date.parse(link.expiresAt), Date.now()) })}</TimeChip>
      </div>
      <ButtonLink href={href(`/p/${link.id}`)} variant="secondary" className="w-full">
        {t("link.openIt")}
      </ButtonLink>
      {signedIn ? null : (
        <ButtonLink href={href("/sign-in")} variant="plain" size="sm" className="self-center">
          {t("link.keep")}
        </ButtonLink>
      )}
    </div>
  )
}
