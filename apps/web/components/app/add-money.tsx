"use client"
import { AEVUM_DISCORD_URL, QDAY_WEB_FAUCET_URL, STARTER_USD } from "@uchi/config"
import { t } from "@uchi/i18n"
import { ArrowUpRight } from "lucide-react"
import { useEffect, useState } from "react"
import { CopyButton } from "@/components/ui/copy"
import { TestNetworkChip } from "@/components/ui/qday"
import { QR } from "@/components/ui/qr"
import { Sheet } from "@/components/ui/sheet"
import { cn } from "@/lib/app/cn"
import { usd } from "@/lib/app/format"
import { useMe } from "./providers"

/**
 * Add money (acceptance/S06.md D-S06-13): **Receive** shows the address as a QR with Copy (money that arrives shows as
 * a toast and a Money in row in Activity); **Get test dollars** walks through QDay's faucet with the address to copy,
 * and the starter dollars while they're still on their way.
 */
export function AddMoney({ open, onClose }: { open: boolean; onClose: () => void }) {
  const me = useMe().data
  const [tab, setTab] = useState<"receive" | "faucet">("receive")
  useEffect(() => {
    if (open) setTab("receive")
  }, [open])
  return (
    <Sheet open={open} onClose={onClose} title={t("add.title")}>
      {me?.signedIn ? (
        <div className="flex flex-col gap-5">
          <div role="tablist" aria-label={t("add.title")} className="flex gap-2">
            {(["receive", "faucet"] as const).map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={cn(
                  "inline-flex h-10 items-center rounded-full px-4 text-[14px] font-semibold whitespace-nowrap transition-colors",
                  tab === id ? "bg-ink text-on-ink" : "bg-wash text-ink hover:bg-rule",
                )}
              >
                {t(`add.tab.${id}`)}
              </button>
            ))}
          </div>
          {tab === "receive" ? (
            <div className="flex flex-col items-center gap-4 text-center">
              <div className="rounded-[20px] bg-white p-3 ring-1 ring-rule">
                <QR value={me.address} size={184} label={t("add.qrLabel")} />
              </div>
              <div className="w-full rounded-lg border border-rule bg-paper p-4 text-left">
                <p className="label text-mute">{t("add.address")}</p>
                <p className="digits mt-2 text-[15px] leading-relaxed break-all">{me.address}</p>
                <CopyButton text={me.address} label={t("app.account.copy")} className="mt-4" />
              </div>
              <p className="text-body-md text-pretty">{t("add.receive")}</p>
              <TestNetworkChip mark />
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {me.starter === "pending" ? (
                <p className="rounded-lg bg-butter px-4 py-3 text-body-sm">
                  {t("add.starterPending", { usd: usd(STARTER_USD) })}
                </p>
              ) : me.starter === "confirmed" ? (
                <p className="rounded-lg bg-wash px-4 py-3 text-body-sm">
                  {t("add.starterGot", { usd: usd(STARTER_USD) })}
                </p>
              ) : null}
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
                  <code className="digits block rounded-md bg-paper px-3 py-2 text-[13px] break-all">
                    /faucet {me.address}
                  </code>
                  <CopyButton
                    text={`/faucet ${me.address}`}
                    label={t("add.faucet.copy")}
                    className="mt-2"
                  />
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
          )}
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
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-ink text-[14px] font-semibold text-on-ink">
        {n}
      </span>
      <div className="min-w-0 flex-1 pt-1">
        <p className="text-[15px] font-semibold text-pretty">{title}</p>
        {children ? <div className="mt-2">{children}</div> : null}
      </div>
    </li>
  )
}
