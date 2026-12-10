"use client"
import { t } from "@uchi/i18n"
import { LogIn } from "lucide-react"
import { EmailField } from "@/components/app/email-field"
import { useMe } from "@/components/app/providers"
import { ButtonLink } from "@/components/ui/button"
import { PageTitle, Panel, Skeleton } from "@/components/ui/panel"
import { useHref } from "@/lib/app/base"

/** Settings: the account's email for now (D-S04-11); devices and data come with the rest of Settings. */
export function SettingsPage() {
  const me = useMe()
  const href = useHref()
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <PageTitle title={t("settings.title")} />
      {me.isPending ? (
        <Skeleton className="h-40 w-full rounded-[30px]" />
      ) : me.data?.signedIn ? (
        <Panel>
          <EmailField
            owner="account"
            title={t("settings.email.title")}
            body={t("email.account.uses")}
          />
        </Panel>
      ) : (
        <Panel className="flex flex-col items-start gap-3">
          <p className="text-[15px] text-body">{t("settings.signedOut")}</p>
          <ButtonLink href={href("/sign-in")}>
            <LogIn className="size-4" aria-hidden />
            {t("app.account.signIn")}
          </ButtonLink>
        </Panel>
      )}
      <p className="text-[14px] text-mute">{t("settings.more")}</p>
    </div>
  )
}
