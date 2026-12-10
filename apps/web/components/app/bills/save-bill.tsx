"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { t } from "@uchi/i18n"
import { BadgeCheck, Bookmark } from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { useHref } from "@/lib/app/base"
import { api, keys } from "@/lib/app/client"

/**
 * Save a bill from its name check in one tap (D-S04-8), named for its kind ("My meter"); renamed on its own page.
 * Once saved, the line opens that page.
 */
export function SaveBill({
  kind,
  serviceId,
  number,
  variant,
  verifiedName,
}: {
  kind: string
  serviceId: string
  number: string
  variant: string | null
  verifiedName: string | null
}) {
  const href = useHref()
  const qc = useQueryClient()
  const saved = useQuery({ queryKey: keys.savedBills, queryFn: api.savedBills })
  const [busy, setBusy] = useState(false)
  if (!saved.isSuccess) return null
  const mine = saved.data.bills.find((b) => b.serviceId === serviceId && b.number === number)
  if (mine)
    return (
      <Link
        href={href(`/bills/${mine.id}`)}
        className="flex w-fit items-center gap-2 text-[14px] font-medium text-mute hover:text-ink hover:underline"
      >
        <BadgeCheck className="size-4 text-delivered" aria-hidden />
        {t("payment.action.saved", { label: mine.label })}
      </Link>
    )
  return (
    <Button
      variant="quiet"
      size="sm"
      className="w-fit"
      busy={busy}
      onClick={async () => {
        setBusy(true)
        await api
          .saveBill({
            label: t(`payment.label.${kind}` as never),
            kind,
            serviceId,
            number,
            variant,
            verifiedName,
          })
          .catch(() => undefined)
        await qc.invalidateQueries({ queryKey: keys.savedBills })
        setBusy(false)
      }}
    >
      {busy ? null : <Bookmark className="size-4" aria-hidden />}
      {t("bill.save")}
    </Button>
  )
}
