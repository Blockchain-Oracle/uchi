"use client"
import type { LinkView } from "@uchi/api"
import { t } from "@uchi/i18n"
import { useEffect, useState } from "react"
import { useMe } from "@/components/app/providers"
import { billerName } from "@/components/ui/biller"
import { Button, ButtonLink } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { Sheet } from "@/components/ui/sheet"
import { useHref } from "@/lib/app/base"
import { api, type BillAskBody } from "@/lib/app/client"
import { billAmount, usd } from "@/lib/app/format"
import { useLinkUrl } from "@/lib/app/link-url"
import { BillCard, left, TimeChip } from "./bill-card"
import { LinkShare } from "./share"
import { LinkWords } from "./words"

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
  const me = useMe().data
  const displayName = me?.signedIn ? (me.displayName ?? "") : ""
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
    // the account's own name (Settings → Account) first, then what this browser typed last
    setAskedBy((v) => v || displayName || localStorage.getItem(NAME_KEY) || "")
  }, [open, displayName])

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
            money={usdNow ? `≈ ${usd(usdNow)}` : kobo ? billAmount(kobo, ask.serviceId) : "—"}
            under={
              <>
                {kobo && usdNow ? `${billAmount(kobo, ask.serviceId)} · ` : ""}
                {t("link.theyPay.note")}
              </>
            }
          />
          <LinkWords askedBy={askedBy} onAskedBy={setAskedBy} note={note} onNote={setNote} />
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
  const money = billAmount(link.bill.kobo, link.bill.serviceId)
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
        <ButtonLink
          href={`${href("/sign-in")}?next=${encodeURIComponent(`/p/${link.id}`)}`}
          variant="plain"
          size="sm"
          className="self-center"
        >
          {t("link.keep")}
        </ButtonLink>
      )}
    </div>
  )
}
