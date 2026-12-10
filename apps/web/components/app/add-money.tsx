"use client"
import { STARTER_USD } from "@uchi/config"
import { t } from "@uchi/i18n"
import { CopyButton } from "@/components/ui/copy"
import { Sheet } from "@/components/ui/sheet"
import { usd } from "@/lib/app/format"
import { useMe } from "./providers"

/** Add money (S02): the account's address to receive test dollars, and where test dollars come from. */
export function AddMoney({ open, onClose }: { open: boolean; onClose: () => void }) {
  const me = useMe().data
  return (
    <Sheet open={open} onClose={onClose} title={t("add.title")}>
      {me?.signedIn ? (
        <div className="flex flex-col gap-5">
          <div className="rounded-lg border border-rule bg-paper p-4">
            <p className="label text-mute">{t("add.address")}</p>
            <p className="digits mt-2 text-[15px] leading-relaxed break-all">{me.address}</p>
            <CopyButton text={me.address} label={t("app.account.copy")} className="mt-4" />
          </div>
          <p className="text-body-md text-pretty">{t("add.receive")}</p>
          {me.starter === "empty" ? null : (
            <p className="rounded-lg bg-butter px-4 py-3 text-body-sm">
              {t("add.starter", { usd: usd(STARTER_USD) })}
            </p>
          )}
        </div>
      ) : (
        <p className="text-body-md">{t("add.none")}</p>
      )}
    </Sheet>
  )
}
