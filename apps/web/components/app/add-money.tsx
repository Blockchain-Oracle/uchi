"use client"
import { AEVUM_DISCORD_URL, QDAY_WEB_FAUCET_URL, STARTER_USD } from "@uchi/config"
import { t } from "@uchi/i18n"
import { ArrowUpRight, Check, ChevronDown, Clock } from "lucide-react"
import { useEffect, useId, useState } from "react"
import { CopyButton } from "@/components/ui/copy"
import { TestNetworkChip } from "@/components/ui/qday"
import { QR } from "@/components/ui/qr"
import { Sheet } from "@/components/ui/sheet"
import { cn } from "@/lib/app/cn"
import { usd } from "@/lib/app/format"
import { useMe } from "./providers"

/** The address on one line, its ends kept: what people check against the sender's screen. */
const lineAddress = (a: string) => `${a.slice(0, 8)}…${a.slice(-8)}`

/**
 * Add money (acceptance/S06.md D-S06-13; one sheet since 10 Dec): the address as a QR and on one line with Copy (money
 * that arrives shows as a toast and a Money in row in Activity); under it, the test dollars: Uchi's own starter grant
 * (one per account and passkey, sent from the treasury when the account is made), and QDay's faucet folded under
 * "Need more?", open by itself when Uchi's starter dollars have run out.
 */
export function AddMoney({ open, onClose }: { open: boolean; onClose: () => void }) {
  const me = useMe().data
  const starter = me?.signedIn ? me.starter : "none"
  const ranOut = starter === "empty" || starter === "none"
  const [more, setMore] = useState(ranOut)
  const moreId = useId()
  useEffect(() => {
    if (open) setMore(ranOut)
  }, [open, ranOut])
  return (
    <Sheet open={open} onClose={onClose} title={t("add.title")}>
      {me?.signedIn ? (
        <div className="flex flex-col gap-6">
          <section className="flex flex-col items-center gap-4">
            <div className="rounded-[20px] bg-white p-3 ring-1 ring-rule">
              <QR value={me.address} size={184} label={t("add.qrLabel")} />
            </div>
            <div className="w-full">
              <p className="label text-mute">{t("add.address")}</p>
              <div className="mt-2 flex items-center gap-2 rounded-full border border-rule bg-paper py-1.5 pr-1.5 pl-4">
                <p
                  className="digits min-w-0 flex-1 truncate text-[14px] sm:text-[15px]"
                  title={me.address}
                >
                  <span aria-hidden>{lineAddress(me.address)}</span>
                  <span className="sr-only">{me.address}</span>
                </p>
                <CopyButton text={me.address} />
              </div>
              <p className="mt-3 text-body-sm text-pretty text-mute">{t("add.receive")}</p>
            </div>
            <TestNetworkChip mark />
          </section>

          <section className="border-t border-rule pt-5">
            <p className="label text-mute">{t("add.test.title")}</p>
            <div className="mt-3 flex items-start gap-3">
              <span
                className={cn(
                  "grid size-8 shrink-0 place-items-center rounded-full",
                  starter === "confirmed"
                    ? "bg-delivered-surface text-delivered"
                    : starter === "pending"
                      ? "bg-butter text-ink"
                      : "bg-wash text-mute",
                )}
                aria-hidden
              >
                {starter === "confirmed" ? (
                  <Check className="size-4" strokeWidth={2.5} />
                ) : (
                  <Clock className="size-4" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold text-pretty">
                  {starter === "confirmed"
                    ? t("add.test.got", { usd: usd(STARTER_USD) })
                    : starter === "pending"
                      ? t("add.test.pending", { usd: usd(STARTER_USD) })
                      : t("add.test.empty")}
                </p>
                <p className="mt-0.5 text-body-sm text-pretty text-mute">
                  {ranOut ? t("add.test.empty.sub") : t("add.test.once")}
                </p>
              </div>
            </div>

            <button
              type="button"
              aria-expanded={more}
              aria-controls={moreId}
              onClick={() => setMore((m) => !m)}
              className="mt-4 flex min-h-11 w-full items-center justify-between gap-3 rounded-[22px] bg-wash px-4 py-2.5 text-left text-[15px] leading-snug font-semibold transition-colors hover:bg-rule"
            >
              <span className="min-w-0 text-pretty">
                {t(ranOut ? "add.test.faucet" : "add.test.more")}
              </span>
              <ChevronDown
                className={cn("size-4 shrink-0 transition-transform", more && "rotate-180")}
                aria-hidden
              />
            </button>
            {more ? (
              <div id={moreId} className="mt-4 flex flex-col gap-4">
                <ol className="flex flex-col gap-4">
                  <Step n={1} title={t("add.faucet.1")}>
                    <a
                      href={AEVUM_DISCORD_URL}
                      target="_blank"
                      rel="noopener"
                      className="inline-flex items-center gap-1 font-semibold underline-offset-4 hover:underline"
                    >
                      {t("add.faucet.discord")}
                      <ArrowUpRight className="size-4" aria-hidden />
                    </a>
                  </Step>
                  <Step n={2} title={t("add.faucet.2")}>
                    <div className="flex items-center gap-2 rounded-full border border-rule bg-paper py-1.5 pr-1.5 pl-4">
                      <code
                        className="digits min-w-0 flex-1 truncate text-[13px]"
                        title={`/faucet ${me.address}`}
                      >
                        /faucet {lineAddress(me.address)}
                      </code>
                      <CopyButton text={`/faucet ${me.address}`} label={t("add.faucet.copy")} />
                    </div>
                  </Step>
                  <Step n={3} title={t("add.faucet.3")} />
                </ol>
                <p className="text-body-sm text-pretty text-mute">
                  {t("add.faucet.web")}{" "}
                  <a
                    href={QDAY_WEB_FAUCET_URL}
                    target="_blank"
                    rel="noopener"
                    className="font-semibold text-ink underline-offset-4 hover:underline"
                  >
                    {t("add.faucet.webLink")}
                  </a>
                </p>
              </div>
            ) : null}
          </section>
        </div>
      ) : (
        <p className="text-body-md">{t("add.none")}</p>
      )}
    </Sheet>
  )
}

function Step({ n, title, children }: { n: number; title: string; children?: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-ink text-[13px] font-semibold text-on-ink">
        {n}
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="text-[15px] font-semibold text-pretty">{title}</p>
        {children ? <div className="mt-2">{children}</div> : null}
      </div>
    </li>
  )
}
