"use client"
/**
 * An AI app's allowance in words (flows/allowance.md): the sentence built from its terms, the app's logo (only for an
 * app Uchi checked), and the one Face ID step that allows, changes or stops it.
 */
import type { AgentAllowanceView, AgentRefusalView, AllowancePreparedAnswer } from "@uchi/api"
import { localeTag, t, tMaybe } from "@uchi/i18n"
import { declineLine, kindShort, periodWord, shortDate } from "./card"
import { api } from "./client"
import { usd } from "./format"
import { signHash } from "./passkey"

/** "Mum's meter, my MTN line and my decoder", in the reader's own language. */
export function listOf(items: string[]): string {
  return new Intl.ListFormat(localeTag(), { style: "long", type: "conjunction" }).format(items)
}

export type Terms = {
  bills: string[]
  cap: string
  most: string | null
  period: AgentAllowanceView["period"]
  endsAt: string
  shopKinds: number[] | null
}

/** "Claude may pay Mum's meter, up to $5.00 every 30 days, at most $2.00 at a time, until 8 Jan." */
export function allowanceSentence(app: string, terms: Terms): string {
  const values = {
    app,
    bills: listOf(terms.bills),
    cap: usd(terms.cap),
    period: periodWord(terms.period),
    date: shortDate(terms.endsAt),
  }
  const main =
    terms.most && terms.most !== terms.cap
      ? t("connect.sentence.most", { ...values, most: usd(terms.most) })
      : t("connect.sentence", values)
  if (!terms.shopKinds || terms.shopKinds.length === 0) return main
  return `${main} ${t("connect.sentence.card", { kinds: listOf(terms.shopKinds.map(kindShort)) })}`
}

export const termsOf = (a: AgentAllowanceView): Terms => ({
  bills: a.bills.map((b) => b.label),
  cap: a.cap,
  most: a.most,
  period: a.period,
  endsAt: a.endsAt,
  shopKinds: a.cardId ? a.shopKinds : null,
})

/** A known app's own logo, only when Uchi checked where it came from: a registered app never borrows one. */
export function appLogo(app: { label: string; verified: boolean }): string | null {
  if (!app.verified) return null
  if (/(^|\.)(claude\.ai|claude\.com|anthropic\.com)$/.test(app.label)) return "/logos/claude.svg"
  if (/(^|\.)(chatgpt\.com|openai\.com)$/.test(app.label)) return "/logos/chatgpt.svg"
  return null
}

export type AllowOutcome =
  | { kind: "allowed"; redirect: string | null; grantId: string }
  | { kind: "cancelled" }
  | { kind: "failed" }
  | { kind: "condition"; id: string; values: Record<string, string> }

/**
 * One Face ID over a prepared allowance operation (Allow, Change or Stop), sent and followed until it is read back on
 * chain; a closed prompt drops it. With a sign-in waiting, the answer carries where the app gets its code.
 */
export async function signAllowance(
  prepared: AllowancePreparedAnswer,
  opts: {
    requestId?: string | undefined
    disconnect?: boolean | undefined
    /** Face ID done: the operation is on its way. */
    onSigned?: () => void
  } = {},
): Promise<AllowOutcome> {
  if (prepared.kind === "condition") return prepared
  const s = await signHash(prepared)
  if (!s.ok) {
    void api.allowanceCancel(prepared.allowanceId).catch(() => undefined)
    return s.reason === "cancelled" ? { kind: "cancelled" } : { kind: "failed" }
  }
  opts.onSigned?.()
  let out = await api
    .allowanceSubmit({
      allowanceId: prepared.allowanceId,
      assertion: s.value,
      requestId: opts.requestId,
      disconnect: opts.disconnect,
    })
    .catch(() => null)
  // still on its way after the server's wait: ask again until it's read back or failed
  for (let i = 0; i < 40 && out?.kind === "sent"; i++) {
    await new Promise((ok) => setTimeout(ok, 1500))
    out = await api.allowanceFinish(prepared.allowanceId, opts.requestId).catch(() => out)
  }
  if (!out) return { kind: "failed" }
  if (out.kind === "allowed") return out
  if (out.kind === "condition") return out
  return { kind: "failed" }
}

/** A refusal in words: a card's decline by its reason, a bill's by its condition with the numbers Aevum gave. */
export function refusalWords(r: AgentRefusalView, appName: string): string {
  if (r.kind === "card") return declineLine({ declineReason: r.condition, declineValues: r.values })
  return tMaybe(`condition.${r.condition}`, { app: appName, ...r.values }) ?? r.condition
}
