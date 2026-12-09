"use client"
import { t } from "@uchi/i18n"
import { ButtonLink } from "@/components/ui/button"
import { useHref } from "@/lib/app/base"

export function SoonCta() {
  const href = useHref()
  return <ButtonLink href={href("/pay")}>{t("soon.cta")}</ButtonLink>
}
