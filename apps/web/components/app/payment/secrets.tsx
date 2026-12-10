"use client"
import type { PrivatePayment } from "@uchi/api"
import { t } from "@uchi/i18n"
import { Check, Lock, Share2 } from "lucide-react"
import { planName } from "@/components/app/pay/spec"
import { Last4 } from "@/components/ui/bill-line"
import { billerName } from "@/components/ui/biller"
import { CopyButton } from "@/components/ui/copy"
import { billAmount, fours } from "@/lib/app/format"

/**
 * What the biller delivered, for the payer only (D-S02-24): the meter screen with the token in groups of four
 * (key-change codes first), WAEC's serial and PIN pairs, JAMB's PIN, Showmax's voucher. Send to… shares the text
 * privately through the phone's share sheet; never a public link.
 */
export function Delivered({ p }: { p: PrivatePayment }) {
  const s = p.secrets
  const biller = billerName(p.serviceId)
  if (!s || (!s.token && !s.cards?.length && !s.pin && !s.voucher)) {
    // no secret to show: airtime, data, TV, postpaid meters
    const line =
      p.kind === "electricity"
        ? t("payment.postpaid")
        : p.kind === "tv"
          ? p.plan
            ? t("payment.planOnSmartcard", { plan: planName(p.plan), last4: p.numberLast4 })
            : t("payment.planRenewed", { last4: p.numberLast4 })
          : p.plan
            ? t("payment.planOn", { plan: planName(p.plan), last4: p.numberLast4 })
            : t("payment.credited", {
                amount: billAmount(p.kobo, p.serviceId),
                last4: p.numberLast4,
              })
    return (
      <section className="flex items-start gap-4 rounded-xl bg-delivered-surface p-5 sm:p-6">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-delivered text-white">
          <Check className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 pt-0.5">
          <p className="font-display text-[20px] leading-tight font-semibold tracking-[-0.025em] text-pretty">
            {line}
          </p>
          <p className="mt-1.5 text-body-sm text-mute">
            {biller} · <Last4 n={p.numberLast4} /> ·{" "}
            <span className="amount">{billAmount(p.kobo, p.serviceId)}</span>
          </p>
        </div>
      </section>
    )
  }
  const shareText = s.token
    ? t("payment.token.shareText", { biller, number: p.number, token: fours(s.token) })
    : s.cards?.length
      ? t("payment.pins.shareText", {
          biller,
          pins: s.cards.map((c) => `${c.serial} ${c.pin}`).join(", "),
        })
      : (s.pin ?? s.voucher ?? "")
  return (
    <section
      aria-labelledby="secret"
      className="relative overflow-hidden rounded-xl bg-ink p-5 text-on-ink sm:p-6"
    >
      <span className="glow" />
      <p className="label relative flex items-center gap-2 text-on-ink/60">
        <Lock className="size-3.5" aria-hidden />
        {t("payment.token.private")}
      </p>
      <div className="relative mt-4 flex items-center justify-between gap-3">
        <h2 id="secret" className="text-sm text-on-ink/65">
          {s.token
            ? t("payment.token.title")
            : s.cards?.length
              ? t("payment.pins.title")
              : s.pin
                ? t("payment.pins.title")
                : t("payment.voucher.title")}
        </h2>
      </div>
      {s.kcts?.length ? (
        <div className="relative mt-4">
          <p className="text-body-sm text-on-ink/65">{t("payment.token.kct")}</p>
          <ol className="mt-2 flex flex-col gap-2">
            {s.kcts.map((k, i) => (
              <li
                key={k}
                className="flex items-center justify-between gap-3 rounded-2xl bg-white/[0.07] px-3 py-2"
              >
                <span className="digits text-[17px]">
                  {i + 1}. {fours(k)}
                </span>
                <CopyButton
                  text={k}
                  compact
                  className="bg-white/10! text-on-ink hover:bg-white/15!"
                />
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      {s.token ? (
        <div className="relative mt-1">
          <p className="digits text-[26px] leading-[1.35] font-semibold sm:text-[30px]">
            {fours(s.token)}
          </p>
          {s.units ? (
            <p className="mt-3 border-t border-white/10 pt-3 text-[14px] text-on-ink/65">
              {t("payment.token.units")} ·{" "}
              <span className="amount font-semibold text-on-ink">{s.units}</span>
            </p>
          ) : null}
        </div>
      ) : null}
      {s.cards?.length ? (
        <ul className="relative mt-2 flex flex-col gap-2">
          {s.cards.map((c) => (
            <li
              key={c.serial}
              className="grid grid-cols-[1fr_auto] items-center gap-x-3 rounded-2xl bg-white/[0.07] px-3.5 py-3"
            >
              <span className="label text-on-ink/55">{t("payment.pins.serial")}</span>
              <span />
              <span className="digits text-[15px]">{c.serial}</span>
              <span />
              <span className="label mt-1.5 text-on-ink/55">{t("payment.pins.pin")}</span>
              <span />
              <span className="digits text-[19px] font-medium">{fours(c.pin)}</span>
              <CopyButton
                text={c.pin}
                label={t("payment.pins.copy")}
                compact
                className="bg-white/10! text-on-ink hover:bg-white/15!"
              />
            </li>
          ))}
        </ul>
      ) : null}
      {s.pin && !s.cards?.length ? (
        <p className="digits relative mt-1 text-[26px] font-semibold sm:text-[30px]">
          {fours(s.pin)}
        </p>
      ) : null}
      {s.voucher ? (
        <p className="digits relative mt-1 text-[22px] font-semibold break-all">{s.voucher}</p>
      ) : null}
      {s.resetToken ? (
        <p className="relative mt-3 text-body-sm text-on-ink/65">
          {t("payment.token.reset")}: <span className="digits">{fours(s.resetToken)}</span>
        </p>
      ) : null}
      {s.configureToken ? (
        <p className="relative mt-1 text-body-sm text-on-ink/65">
          {t("payment.token.configure")}: <span className="digits">{fours(s.configureToken)}</span>
        </p>
      ) : null}
      <div className="relative mt-5 flex flex-wrap gap-2">
        {s.token || s.voucher || (s.pin && !s.cards?.length) ? (
          <CopyButton
            text={s.token ?? s.voucher ?? s.pin ?? ""}
            label={
              s.token
                ? t("payment.token.copy")
                : s.voucher
                  ? t("payment.voucher.copy")
                  : t("payment.pins.copy")
            }
            className="h-11! border-0! bg-on-ink! px-5! text-[15px]! text-ink! hover:bg-white!"
          />
        ) : null}
        <button
          type="button"
          onClick={async () => {
            if (navigator.share) await navigator.share({ text: shareText }).catch(() => undefined)
            else await navigator.clipboard.writeText(shareText).catch(() => undefined)
          }}
          className="inline-flex h-11 items-center gap-1.5 rounded-full bg-white/10 px-5 text-[15px] font-semibold text-on-ink transition-colors hover:bg-white/15"
        >
          <Share2 className="size-4" aria-hidden />
          {t("payment.token.sendTo")}
        </button>
      </div>
    </section>
  )
}
