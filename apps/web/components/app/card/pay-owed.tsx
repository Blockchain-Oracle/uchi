"use client"
import { useQueryClient } from "@tanstack/react-query"
import { t } from "@uchi/i18n"
import { TriangleAlert } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { ConditionLine } from "@/components/ui/condition"
import { signCardOperation } from "@/lib/app/card"
import { api, keys } from "@/lib/app/client"
import { usd } from "@/lib/app/format"
import { useMethodName } from "@/lib/app/passkey"

/**
 * You owe (flows/card.md § One purchase): a shop charged more than was held and Uchi paid the rest. One Face ID pays
 * it back from the balance; until then the chain declines this account's new purchases.
 */
export function PayOwed({ cardId, owed }: { cardId: string; owed: string }) {
  const qc = useQueryClient()
  const method = useMethodName()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ id: string; values: Record<string, string> } | null>(
    null,
  )
  const [note, setNote] = useState<string | null>(null)

  async function refresh() {
    await qc.invalidateQueries({ queryKey: keys.card(cardId) })
    await qc.invalidateQueries({ queryKey: keys.cards })
    await qc.invalidateQueries({ queryKey: ["purchase"] })
  }

  async function pay() {
    setBusy(true)
    setProblem(null)
    setNote(null)
    const prepared = await api.cardOwed(cardId).catch(() => null)
    if (prepared?.kind === "none") {
      setBusy(false)
      setNote(t("card.owed.paid"))
      await refresh()
      return
    }
    const out = prepared ? await signCardOperation(prepared) : ({ kind: "failed" } as const)
    setBusy(false)
    if (out.kind === "sent") {
      setNote(t("card.owed.paid"))
      await refresh()
    } else if (out.kind === "condition") setProblem({ id: out.id, values: out.values })
    else if (out.kind === "cancelled") setNote(t("card.limit.cancelled"))
    else setNote(t("system.error.title"))
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg bg-warning-surface p-4">
      <p className="flex items-start gap-2 text-body-sm text-ink">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
        {t("card.owed.banner", { usd: usd(owed) })}
      </p>
      {problem ? <ConditionLine id={problem.id} values={problem.values} /> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" onClick={() => void pay()} busy={busy} aria-busy={busy}>
          {t("card.owed.pay", { usd: usd(owed), method })}
        </Button>
        {note ? (
          <span role="status" className="text-body-sm text-mute">
            {note}
          </span>
        ) : null}
      </div>
    </div>
  )
}
