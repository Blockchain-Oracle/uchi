import { BILL_KINDS, type BillKind } from "@uchi/config"
import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { Suspense } from "react"
import { PayFlow } from "@/components/app/pay/flow"

type Props = { params: Promise<{ kind: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { kind } = await params
  return BILL_KINDS.includes(kind as BillKind) ? { title: t(`kind.${kind as BillKind}`) } : {}
}

export default async function PayKind({ params }: Props) {
  const { kind } = await params
  if (!BILL_KINDS.includes(kind as BillKind)) notFound()
  return (
    <Suspense>
      <PayFlow kind={kind as BillKind} />
    </Suspense>
  )
}
