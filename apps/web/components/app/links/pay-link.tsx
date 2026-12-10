"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { LinkView, Preview, PrivatePayment } from "@uchi/api"
import { type BillKind, SUPPORT_EMAIL } from "@uchi/config"
import { isFinal } from "@uchi/core"
import { t } from "@uchi/i18n"
import {
  BadgeCheck,
  Fingerprint,
  KeyRound,
  PencilLine,
  ScanFace,
  ShieldCheck,
  Undo2,
  Wallet,
} from "lucide-react"
import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import { EmailField } from "@/components/app/email-field"
import { Review } from "@/components/app/pay/review"
import { specFor } from "@/components/app/pay/spec"
import { Delivered } from "@/components/app/payment/secrets"
import { headline, Timeline } from "@/components/app/payment/timeline"
import { billerName } from "@/components/ui/biller"
import { Button, ButtonLink } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { Panel, Skeleton } from "@/components/ui/panel"
import { TestNetworkChip } from "@/components/ui/qday"
import { Sheet } from "@/components/ui/sheet"
import { StatusPill } from "@/components/ui/status-pill"
import { useHref } from "@/lib/app/base"
import { api, type BillAskBody } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { billAmount, usd } from "@/lib/app/format"
import { useHydrated } from "@/lib/app/hydrated"
import { useLinkUrl } from "@/lib/app/link-url"
import { useLive } from "@/lib/app/live"
import { useMethodKind, useMethodName } from "@/lib/app/passkey"
import { BillCard, left, TimeChip } from "./bill-card"
import { PriceInput, useBillPrice } from "./price"
import { LinkShare } from "./share"
import { WalletPay } from "./wallet-pay"
import { LinkWords } from "./words"

type Stop = { id: string; values: Record<string, string> }

/**
 * A pay link as whoever opens it sees it (product-fidelity/flows/pay-link.md): who asks and why, the bill with its
 * name checked again and today's price, then Face ID or a wallet; the asker sees their own link to share or cancel;
 * once paid, the payment itself for the asker and the payer, the public receipt for anyone else.
 */
export function PayLink({ initial }: { initial: LinkView }) {
  const qc = useQueryClient()
  const id = initial.id
  const key = ["link", id]
  const q = useQuery({
    queryKey: key,
    queryFn: () => api.link(id).then((r) => r.link),
    initialData: initial,
  })
  const link = q.data
  const pay = link.payment
  const done =
    link.state === "cancelled" ||
    link.state === "replaced" ||
    link.state === "expired" ||
    (link.state === "paid" && pay !== null && ["delivered", "reclaimed"].includes(pay.status))
  useLive(
    `link=${encodeURIComponent(id)}`,
    (e) => {
      if (e.type === "link") qc.setQueryData(key, e.link)
    },
    { poll: () => q.refetch().then(() => undefined), done },
  )

  // a payer's hold ends by the clock, not by a change anyone is told about: read the link again when it does, so the
  // live dot goes and "Someone is paying this now" reopens for everyone else
  const leaseEnds = link.state === "being_paid" ? link.leaseUntil : null
  useEffect(() => {
    if (!leaseEnds) return
    const id = setTimeout(
      () => void q.refetch(),
      Math.max(0, Date.parse(leaseEnds) - Date.now()) + 1_000,
    )
    return () => clearTimeout(id)
  }, [leaseEnds, q.refetch])

  // the payer's own attempt before its money moved (Face ID or the wallet still signing) or one that took nothing: the
  // ways to pay stay on the page, so the review or the wallet steps carry on and a refused attempt can be tried again
  const trying = link.viewer.payer && (pay?.status === "signing" || pay?.status === "not_funded")
  const payable =
    !link.viewer.owner &&
    (link.state === "open" || link.state === "refunded" || (link.state === "being_paid" && trying))
  const pv = useQuery({
    // the payer's own lease is still a payable link to them: no fresh price just because they started
    queryKey: ["link-preview", id, link.state === "being_paid" ? "open" : link.state],
    queryFn: () => api.linkPreview(id),
    enabled: payable,
    refetchInterval: 45_000,
    staleTime: 30_000,
    retry: false,
  })
  const [fresh, setFresh] = useState<Preview | null>(null)
  const preview = fresh ?? (pv.data?.kind === "preview" ? pv.data.preview : null)
  const stop: Stop | null =
    pv.data && pv.data.kind === "condition" ? { id: pv.data.id, values: pv.data.values } : null

  // the asker of a link that can be paid again reads it as they made it: the naira, the dollars set when someone pays
  const ownerOpen = link.viewer.owner && ["open", "refunded", "being_paid"].includes(link.state)
  const money = preview
    ? usd(preview.usd)
    : pay && !ownerOpen
      ? usd(pay.usd)
      : payable && pv.isPending
        ? null
        : billAmount(link.bill.kobo, link.bill.serviceId)

  const open = ["open", "refunded", "being_paid"].includes(link.state)
  return (
    <div className="flex flex-col gap-5 pb-6">
      <h1 className="sr-only">{t("p.title")}</h1>
      <Banner link={link} stop={stop} />
      <Asked link={link} />
      <BillCard
        serviceId={link.bill.serviceId}
        kind={link.bill.kind}
        name={link.viewer.owner ? (link.owner?.verifiedName ?? null) : link.bill.nameMasked}
        last4={link.bill.numberLast4}
        plan={link.bill.plan}
        // the asker reads it as on the sheet that made it; their bar below says the state and the time once
        label={link.viewer.owner && open ? t("link.theyPay") : undefined}
        money={money ?? <Skeleton className="h-10 w-36" />}
        under={
          preview
            ? t("p.rate", {
                naira: billAmount(preview.kobo, link.bill.serviceId),
                rate: preview.rate.text,
              })
            : money && pay && !ownerOpen
              ? billAmount(link.bill.kobo, link.bill.serviceId)
              : link.viewer.owner && open
                ? t("link.theyPay.note")
                : null
        }
        chip={
          !link.viewer.owner && open ? (
            <TimeChip live={link.state === "being_paid"}>
              {t("p.left", { left: left(Date.parse(link.expiresAt), Date.now()) })}
            </TimeChip>
          ) : null
        }
      />

      {link.viewer.owner ? (
        <Owner link={link} onChange={(l) => qc.setQueryData(key, l)} />
      ) : link.state === "paid" || (link.viewer.payer && pay && !trying) ? (
        <Paid link={link} />
      ) : payable && !stop ? (
        <Payable
          link={link}
          preview={preview}
          onPreview={(p) => setFresh(p)}
          onSent={() => void q.refetch()}
        />
      ) : null}

      {/* a promise about paying: shown while the link can be paid, not under one that ended or delivered */}
      {open ? (
        <p className="flex gap-2.5 text-[14px] text-mute">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-delivered" aria-hidden />
          {t("p.promise")}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TestNetworkChip mark />
        {/* support gets the link's id and nothing else (D-S04-10) */}
        <a
          href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`${t("payment.action.help")} · ${link.id}`)}&body=${encodeURIComponent(t("p.help.body", { id: link.id }))}`}
          className="text-[14px] font-semibold text-mute underline-offset-4 hover:text-ink hover:underline"
        >
          {t("payment.action.help")}
        </a>
      </div>
    </div>
  )
}

/** Who asks, and their note as a speech bubble. */
function Asked({ link }: { link: LinkView }) {
  return (
    <section className="flex flex-col gap-2.5">
      <p className="label text-mute">{t("p.askedBy")}</p>
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center rounded-full bg-ink font-display text-[17px] font-semibold text-on-ink"
        >
          {link.askedBy.trim().charAt(0).toUpperCase()}
        </span>
        <p className="min-w-0 truncate font-display text-[22px] font-semibold tracking-[-0.03em]">
          {link.askedBy}
        </p>
      </div>
      {link.note ? (
        <p className="w-fit max-w-full rounded-[22px] rounded-tl-[12px] bg-card px-4 py-3 text-[15px] text-pretty break-words shadow-[0_1px_3px_rgb(22_22_23/0.08)] ring-1 ring-rule">
          {link.note}
        </p>
      ) : null}
    </section>
  )
}

/** The link's state above the bill, in the status pill's colours, with its one way forward. */
function Banner({ link, stop }: { link: LinkView; stop: Stop | null }) {
  const href = useHref()
  if (link.viewer.owner) return null
  const asker = link.askedBy
  let tone: "ink" | "wash" | "refund" | "warning" = "wash"
  let Icon: typeof Undo2 | null = null
  let text: string | null = null
  let action: React.ReactNode = null
  if (stop?.id === "name-changed") {
    tone = "warning"
    text = t("condition.name-changed", { asker })
  } else if (link.state === "being_paid" && !link.viewer.payer) {
    tone = "ink"
    text = t("p.state.being_paid")
  } else if (stop?.id === "link-being-paid") {
    tone = "ink"
    text = t("p.state.being_paid")
  } else if (link.state === "expired") text = t("p.state.expired", { asker })
  else if (link.state === "cancelled") text = t("p.state.cancelled")
  else if (link.state === "replaced") {
    text = t("p.state.replaced")
    action = link.replacedBy ? (
      <ButtonLink href={href(`/p/${link.replacedBy}`)} size="sm" variant="secondary">
        {t("condition.link-replaced.fix")}
      </ButtonLink>
    ) : null
  } else if (link.state === "refunded") {
    tone = "refund"
    Icon = Undo2
    text = t("p.state.refunded")
  } else if (link.state === "open" && link.viewer.payer && link.payment?.status === "not_funded") {
    Icon = ShieldCheck
    text = t("p.state.tookNothing")
  } else if (stop) {
    return <ConditionLine id={stop.id} values={stop.values} />
  }
  if (!text) return null
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 rounded-[22px] px-4 py-3.5 text-[15px] font-medium",
        tone === "ink" && "bg-wash text-ink",
        tone === "wash" && "bg-wash text-ink",
        tone === "refund" && "bg-refund-surface text-refund",
        tone === "warning" && "bg-warning-surface text-warning",
      )}
    >
      <span className="flex items-center gap-2.5">
        {tone === "ink" ? (
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full bg-live motion-safe:animate-pulse"
          />
        ) : Icon ? (
          <Icon className="size-4 shrink-0" aria-hidden />
        ) : null}
        {text}
      </span>
      {action}
    </div>
  )
}

/** The two ways to pay: Face ID (the review sheet, through the link) and a wallet. */
/** The payer's own way to sign (Face ID, Touch ID, a passkey) and its mark, the same on /p and /t. */
export function usePayMethod() {
  const method = useMethodName()
  const methodKind = useMethodKind()
  const Glyph = methodKind === "iphone" ? ScanFace : methodKind === "mac" ? Fingerprint : KeyRound
  return { method, Glyph }
}

export function Payable({
  link,
  preview,
  onPreview,
  onSent,
  start,
}: {
  link: LinkView
  preview: Preview | null
  onPreview: (p: Preview) => void
  onSent: () => void
  /** the way the payer already picked on the page before (a sticker's): its review or the wallet steps open at once */
  start?: "review" | "wallet"
}) {
  const [reviewing, setReviewing] = useState(start === "review")
  const [wallet, setWallet] = useState(start === "wallet")
  const [walletBusy, setWalletBusy] = useState(false)
  const { method, Glyph } = usePayMethod()
  const kind = link.bill.kind as BillKind
  const numberKind = t(
    `pay.number.title.${specFor(kind, link.bill.serviceId).numberKind}`,
  ).toLowerCase()

  return (
    <section className="flex flex-col gap-3">
      {link.paidBefore ? (
        <p className="flex items-center gap-2 text-[14px] font-medium text-delivered">
          <BadgeCheck className="size-4" aria-hidden />
          {t("p.paidBefore", { numberKind })}
        </p>
      ) : link.viewer.signedIn ? (
        <p className="text-[14px] text-mute">{t("p.firstTime", { numberKind })}</p>
      ) : null}
      <Button
        size="lg"
        className="w-full"
        disabled={!preview || walletBusy}
        onClick={() => setReviewing(true)}
      >
        <Glyph className="size-5" aria-hidden />
        {t("p.payWith", { usd: preview ? usd(preview.usd) : "…", method })}
      </Button>
      {wallet ? (
        <WalletPay
          link={link}
          preview={preview}
          onPreview={onPreview}
          onSent={onSent}
          onBusy={setWalletBusy}
        />
      ) : (
        <Button variant="quiet" className="w-full" onClick={() => setWallet(true)}>
          <Wallet className="size-4" aria-hidden />
          {t("p.payWallet")}
        </Button>
      )}
      <Review
        open={reviewing}
        onClose={() => setReviewing(false)}
        ask={{
          kind,
          serviceId: link.bill.serviceId,
          number: "",
          ...(link.bill.variant ? { variant: link.bill.variant } : {}),
        }}
        summary={{
          number: `•••• ${link.bill.numberLast4}`,
          detail: link.bill.plan,
          name: link.bill.nameMasked,
        }}
        sms={null}
        linkId={link.id}
      />
    </section>
  )
}

/** Paid: the payment itself for the asker and the payer (the token too), the receipt for anyone else. */
function Paid({ link }: { link: LinkView }) {
  const href = useHref()
  const method = useMethodName()
  const hydrated = useHydrated()
  const p = link.payment
  if (!p) return null
  const mine = link.viewer.owner || link.viewer.payer
  const head = headline(p, method, hydrated)
  // a wallet's refund goes back to that wallet, not to an account here
  const line =
    p.status === "refunded" && link.paidFrom
      ? t("payment.line.refundedTo", { usd: usd(p.usd), to: link.paidFrom })
      : head.line
  const sub = head.sub
  const priv = mine && "secrets" in p ? (p as PrivatePayment) : null
  return (
    <section className="flex flex-col gap-4">
      <Panel className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-display text-[20px] font-semibold tracking-[-0.02em]">{line}</p>
          <StatusPill status={p.status} />
        </div>
        {sub ? <p className="text-[14px] text-mute">{sub}</p> : null}
        {link.paidFrom ? (
          <p className="digits text-[13px] text-mute">
            {t("link.owner.paidFrom", { from: link.paidFrom })}
          </p>
        ) : null}
      </Panel>
      {priv && p.status === "delivered" ? <Delivered p={priv} /> : null}
      <Timeline p={p} />
      {/* its promise is about what's still to come: once it was delivered or the money came back, it has nothing to keep */}
      {link.viewer.payer && !link.viewer.owner && p.status !== "delivered" && !isFinal(p.status) ? (
        <EmailField
          owner={link.viewer.signedIn ? "account" : "payment"}
          id={link.viewer.signedIn ? undefined : p.id}
          title={t("email.payment.title")}
          body={t("email.payment.body")}
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        {link.viewer.payer && link.viewer.signedIn ? (
          <ButtonLink href={href(`/payments/${p.id}`)} variant="secondary">
            {t("p.seePayment")}
          </ButtonLink>
        ) : null}
        <ButtonLink href={`/r/${p.slug}`} variant="quiet">
          {t("receipt.title")}
        </ButtonLink>
      </div>
    </section>
  )
}

/** The asker's own link: where it stands, the share block, and Cancel or Ask again. */
function Owner({ link, onChange }: { link: LinkView; onChange: (l: LinkView) => void }) {
  const [confirm, setConfirm] = useState(false)
  const [editing, setEditing] = useState(false)
  const router = useRouter()
  const href = useHref()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<Stop | null>(null)
  const url = useLinkUrl(link.id)
  const biller = billerName(link.bill.serviceId)
  const money = billAmount(link.bill.kobo, link.bill.serviceId)
  const shareable = ["open", "refunded", "being_paid"].includes(link.state)
  const changeable = ["open", "refunded", "expired"].includes(link.state)
  const state =
    link.state === "open"
      ? t("link.owner.open", { left: left(Date.parse(link.expiresAt), Date.now()) })
      : t(`link.owner.${link.state}`)

  const run = async (what: "cancel" | "again") => {
    setBusy(true)
    setNote(null)
    try {
      const r = what === "cancel" ? await api.cancelLink(link.id) : await api.askAgain(link.id)
      if (r.kind === "condition") setNote({ id: r.id, values: r.values })
      else onChange(r.link)
    } catch {
      setNote({ id: "rate-unavailable", values: {} })
    } finally {
      setBusy(false)
      setConfirm(false)
    }
  }

  // a link that ended without its bill waits on the asker: the state and its way forward sit on top, not under the QR
  const waiting = link.state === "refunded" || link.state === "expired"
  const againRow = (
    <div className="flex flex-wrap gap-2">
      <Button busy={busy} onClick={() => void run("again")}>
        {t("link.again")}
      </Button>
      {link.state !== "expired" ? (
        <Button variant="secondary" disabled={busy} onClick={() => setConfirm(true)}>
          {t("link.cancel")}
        </Button>
      ) : null}
    </div>
  )

  return (
    <section className="flex flex-col gap-4">
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-2 rounded-[22px] px-4 py-3.5",
          link.state === "refunded" ? "bg-refund-surface text-refund" : "bg-wash",
        )}
      >
        <p className="text-[15px] font-semibold">{t("p.manage")}</p>
        <p
          className={cn(
            "flex items-center gap-1.5 text-[14px]",
            link.state === "refunded" ? "font-medium" : "text-mute",
          )}
        >
          {link.state === "refunded" ? <Undo2 className="size-4 shrink-0" aria-hidden /> : null}
          {state}
        </p>
        {/* the asker's own way to the link that replaced this one (payers get it in the banner) */}
        {link.state === "replaced" && link.replacedBy ? (
          <ButtonLink href={href(`/p/${link.replacedBy}`)} size="sm" variant="secondary">
            {t("condition.link-replaced.fix")}
          </ButtonLink>
        ) : null}
        {waiting ? <div className="basis-full pt-1.5">{againRow}</div> : null}
      </div>
      {link.state === "paid" ? <Paid link={link} /> : null}
      {shareable ? (
        <LinkShare
          url={url}
          title={t("link.ask.title")}
          text={t("link.share.text", {
            biller,
            naira: money,
            name: link.bill.nameMasked ? ` · ${link.bill.nameMasked}` : "",
          })}
        />
      ) : null}
      {/* "when it's paid, with the token": once the bill was delivered (or its money came back) there's nothing left to send */}
      {!["cancelled", "replaced", "expired"].includes(link.state) &&
      !(
        link.state === "paid" &&
        link.payment &&
        (link.payment.status === "delivered" || isFinal(link.payment.status))
      ) ? (
        <EmailField
          owner={link.viewer.signedIn ? "account" : "link"}
          id={link.viewer.signedIn ? undefined : link.id}
          title={t("email.link.title")}
          body={t("email.link.body")}
        />
      ) : null}
      {note ? <ConditionLine id={note.id} values={note.values} /> : null}
      {changeable && !waiting ? (
        <div className="flex flex-wrap gap-2">
          {link.state === "open" && link.owner ? (
            <Button variant="secondary" disabled={busy} onClick={() => setEditing(true)}>
              <PencilLine className="size-4" aria-hidden />
              {t("link.edit")}
            </Button>
          ) : null}
          {link.state !== "expired" ? (
            <Button variant="secondary" disabled={busy} onClick={() => setConfirm(true)}>
              {t("link.cancel")}
            </Button>
          ) : null}
        </div>
      ) : null}
      <Sheet
        open={confirm}
        onClose={() => setConfirm(false)}
        title={t("link.cancel.title")}
        locked={busy}
      >
        <div className="flex flex-col gap-4">
          <p className="text-[15px] text-body">{t("link.cancel.body")}</p>
          <Button size="lg" className="w-full" busy={busy} onClick={() => void run("cancel")}>
            {t("link.cancel")}
          </Button>
          <Button
            variant="quiet"
            className="w-full"
            disabled={busy}
            onClick={() => setConfirm(false)}
          >
            {t("link.cancel.keep")}
          </Button>
        </div>
      </Sheet>
      {link.owner ? (
        <EditSheet
          key={editing ? "open" : "closed"}
          link={link}
          ask={link.owner.ask as BillAskBody}
          open={editing}
          onClose={() => setEditing(false)}
          onEdited={(l) => {
            setEditing(false)
            onChange(l)
            router.replace(href(`/p/${l.id}`))
          }}
        />
      ) : null}
    </section>
  )
}

/**
 * Edit before anyone pays (D-S04-2): the amount or the plan, the name and the note. A new link replaces this one;
 * the old address says where the new one is. Refused while someone is paying (`link-being-paid`).
 */
function EditSheet({
  link,
  ask,
  open,
  onClose,
  onEdited,
}: {
  link: LinkView
  ask: BillAskBody
  open: boolean
  onClose: () => void
  onEdited: (l: LinkView) => void
}) {
  const kind = link.bill.kind as BillKind
  const price = useBillPrice({
    kind,
    serviceId: link.bill.serviceId,
    renewKobo: kind === "tv" ? link.bill.kobo : null,
    start: { kobo: ask.kobo ?? null, plan: ask.plan ?? null },
  })
  const [askedBy, setAskedBy] = useState(link.askedBy)
  const [note, setNote] = useState(link.note ?? "")
  const [busy, setBusy] = useState(false)
  const [stop, setStop] = useState<Stop | null>(null)
  const priced = price.keypad || kind === "data" ? price.ready : true

  const save = async () => {
    if (!askedBy.trim()) return setStop({ id: "asked-by-missing", values: {} })
    setBusy(true)
    setStop(null)
    try {
      const r = await api.editLink(link.id, {
        ask: {
          ...ask,
          ...(price.keypad && price.kobo ? { kobo: price.kobo.toString() } : {}),
          ...(kind === "data" && price.plan ? { plan: price.plan } : {}),
        },
        askedBy: askedBy.trim(),
        ...(note.trim() ? { note: note.trim() } : {}),
      })
      if (r.kind === "made") onEdited(r.link)
      else setStop({ id: r.id, values: r.values })
    } catch {
      setStop({ id: "network", values: {} })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={t("link.edit.title")} locked={busy}>
      <div className="flex flex-col gap-4">
        <PriceInput price={price} they />
        <LinkWords askedBy={askedBy} onAskedBy={setAskedBy} note={note} onNote={setNote} />
        <p className="text-[14px] text-mute">{t("link.edit.body")}</p>
        {stop ? <ConditionLine id={stop.id} values={stop.values} /> : null}
        <Button
          size="lg"
          className="w-full"
          busy={busy}
          disabled={!priced}
          onClick={() => void save()}
        >
          {t("link.edit.save")}
        </Button>
      </div>
    </Sheet>
  )
}
