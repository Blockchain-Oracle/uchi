import { t } from "@uchi/i18n"
import {
  opsBalances,
  opsCards,
  opsLog,
  opsLookup,
  opsNumbers,
  opsQueue,
  opsSwitches,
  rolesOf,
  statusSnapshot,
} from "@uchi/services"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { OpsConsole } from "@/components/app/ops/console"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

export function generateMetadata(): Metadata {
  return { title: t("ops.meta"), robots: { index: false } }
}
export const dynamic = "force-dynamic"

/**
 * The ops console (acceptance/S07.md D-S07-1, D-S07-7): read on the server for operators only; anyone else, signed in
 * or not, gets the app's 404, so the page isn't advertised. Changes go through `/api/ops/prepare` and `/act`.
 */
export default async function Ops({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; day?: string }>
}) {
  const v = await viewer()
  const roles = rolesOf(v)
  if (!v || !roles.length) notFound()
  const { q, day } = await searchParams
  const d = db()
  const [switches, status, balances, queue, cards, numbers, log, found] = await Promise.all([
    opsSwitches(d, true),
    statusSnapshot(d),
    opsBalances(d),
    opsQueue(d),
    opsCards(d),
    opsNumbers(d),
    opsLog(d),
    q ? opsLookup(d, q.slice(0, 120), day) : null,
  ])
  return (
    <OpsConsole
      roles={[...roles]}
      switches={switches}
      payingOnChain={status.paying.onChain}
      billers={status.billers}
      gateway={status.card.gateway}
      balances={balances}
      queue={queue}
      cards={cards}
      numbers={numbers}
      log={log}
      lookup={q ? { q, day: day ?? "", found } : null}
    />
  )
}
