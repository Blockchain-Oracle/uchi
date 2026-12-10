import { AEVUM_EXPLORER_URL } from "@uchi/config"
import { localeTag, t } from "@uchi/i18n"
import { checkPrintToken, statementOf, statementUsd, viewerOfAccount } from "@uchi/services"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { PrintReady } from "@/components/print/ready"
import { Wordmark } from "@/components/uchi-mark"
import { db } from "@/lib/server/db"

export function generateMetadata(): Metadata {
  return {
    title: t("statement.title"),
    robots: { index: false, follow: false },
  }
}
export const dynamic = "force-dynamic"

type Props = {
  params: Promise<{ month: string }>
  searchParams: Promise<{ a?: string; t?: string; size?: string }>
}

const LONG = () =>
  new Intl.DateTimeFormat(localeTag(), {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
const ROW = () =>
  new Intl.DateTimeFormat(localeTag(), {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Africa/Lagos",
  })
const date = (ymd: string) => LONG().format(new Date(`${ymd}T00:00:00Z`))
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`

/** A month's statement as Gotenberg prints it (A25): balances from the ledger, every row of Activity, Aevum links. */
export default async function PrintStatement({ params, searchParams }: Props) {
  const { month } = await params
  const { a, t: token, size } = await searchParams
  if (!a || !checkPrintToken(token, `statement:${a}:${month}`)) notFound()
  const v = await viewerOfAccount(db(), a)
  if (!v) notFound()
  const s = await statementOf(db(), v, month)
  if (!s) notFound()
  const monthName = new Intl.DateTimeFormat(localeTag(), {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T00:00:00Z`))
  return (
    <main className="mx-auto w-full max-w-[760px] bg-white text-ink">
      <style>{`@page { size: ${size === "letter" ? "letter" : "A4"}; margin: 14mm 12mm; } html, body { background: #fff !important; }`}</style>
      <header className="flex items-start justify-between gap-6 border-b border-rule pb-5">
        <div>
          <Wordmark className="text-[24px]" />
          <p className="mt-3 font-display text-[28px] leading-tight font-semibold tracking-[-0.04em]">
            {t("statement.heading", { month: monthName })}
          </p>
          <p className="mt-1 text-[13px] text-mute">
            {t("statement.range", { from: date(s.from), to: date(s.to) })}
          </p>
        </div>
        <div className="text-right text-[12px]">
          {s.name ? <p className="font-semibold">{s.name}</p> : null}
          <p className="digits text-mute">{s.address}</p>
          <p className="mt-1 text-mute">{t("statement.network")}</p>
        </div>
      </header>

      <dl className="grid grid-cols-4 gap-3 py-5">
        {[
          [t("statement.opening"), statementUsd(s.opening)],
          [t("statement.in"), statementUsd(s.moneyIn)],
          [t("statement.out"), statementUsd(s.moneyOut)],
          [t("statement.closing"), statementUsd(s.closing)],
        ].map(([k, v]) => (
          <div key={k} className="rounded-2xl border border-rule p-3">
            <dt className="label text-[10px] text-mute">{k}</dt>
            <dd className="amount mt-1.5 font-display text-[20px] font-semibold tracking-[-0.03em]">
              {v}
            </dd>
          </div>
        ))}
      </dl>
      <p className="-mt-2 pb-4 text-[11px] text-mute">
        {s.checked
          ? s.checked.agrees
            ? t("statement.checked", { balance: statementUsd(s.checked.balance) })
            : t("statement.differs", { balance: statementUsd(s.checked.balance) })
          : t("statement.ledger")}
      </p>

      {s.lines.length ? (
        <table className="w-full border-collapse text-[12px]">
          <thead>
            <tr className="label border-b border-ink text-left text-[10px] text-mute">
              <th className="py-2 pr-2 font-normal">{t("statement.col.when")}</th>
              <th className="py-2 pr-2 font-normal">{t("statement.col.what")}</th>
              <th className="py-2 pr-2 font-normal">{t("statement.col.status")}</th>
              <th className="py-2 pr-2 text-right font-normal">{t("statement.col.amount")}</th>
              <th className="py-2 text-right font-normal">{t("statement.col.aevum")}</th>
            </tr>
          </thead>
          <tbody>
            {s.lines.map((l) => {
              const u = BigInt(l.usd)
              return (
                <tr
                  key={`${l.at}-${l.what}-${l.tx ?? ""}`}
                  className="break-inside-avoid border-b border-rule align-top"
                >
                  <td className="digits py-2 pr-2 whitespace-nowrap text-mute">
                    {ROW().format(new Date(l.at))}
                  </td>
                  <td className="py-2 pr-2">
                    <span className="font-semibold">{l.what}</span>
                    <span className="block text-[11px] text-mute">{l.detail}</span>
                  </td>
                  <td className="py-2 pr-2 text-mute">{l.status}</td>
                  <td
                    className={`amount py-2 pr-2 text-right font-semibold whitespace-nowrap ${u > 0n ? "text-delivered" : ""}`}
                  >
                    {u === 0n ? statementUsd("0") : statementUsd(l.usd, true)}
                  </td>
                  <td className="digits py-2 text-right whitespace-nowrap">
                    {l.tx ? (
                      <a
                        href={`${AEVUM_EXPLORER_URL}/tx/${l.tx}`}
                        className="underline underline-offset-2"
                      >
                        {short(l.tx)}
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : (
        <p className="py-8 text-center text-[13px] text-mute">{t("statement.none")}</p>
      )}
      <p className="mt-6 text-[11px] text-mute">{t("statement.foot")}</p>
      <PrintReady />
    </main>
  )
}
