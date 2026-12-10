"use client"
/**
 * Face ID for S06's operations: an auto top-up's Turn on, Change and Stop, adding or removing a device, and deleting
 * the account. Each is prepared by the server, signed here, sent and waited for; a closed prompt drops the waiting
 * operation and reads "Nothing was sent".
 */
import type { AccountPreparedAnswer, AutoPreparedAnswer } from "@uchi/api"
import { api, type Condition } from "./client"
import { signHash } from "./passkey"

export type OpOutcome =
  | { kind: "done" }
  | { kind: "cancelled" }
  | { kind: "failed" }
  | { kind: "slow" }
  | Condition

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

/** Turn on, Change or Stop an auto top-up. */
export async function signAuto(
  prepared: AutoPreparedAnswer,
  onSigned?: () => void,
): Promise<OpOutcome & { autoTopupId?: string }> {
  if (prepared.kind === "condition") return prepared
  const id = prepared.allowanceId
  const s = await signHash(prepared)
  if (!s.ok) {
    void api.autoCancel(id).catch(() => undefined)
    return s.reason === "cancelled" ? { kind: "cancelled" } : { kind: "failed" }
  }
  onSigned?.()
  let out = await api.autoSubmit(id, s.value).catch(() => null)
  for (let i = 0; i < 40 && out?.kind === "sent"; i++) {
    await wait(1500)
    out = await api.autoFinish(id).catch(() => out)
  }
  if (!out) return { kind: "failed" }
  if (out.kind === "done") return { kind: "done", autoTopupId: id }
  if (out.kind === "condition") return out
  if (out.kind === "sent") return { kind: "slow", autoTopupId: id }
  return { kind: "failed" }
}

/** Add or remove a device, or delete the account. */
export async function signAccountOp(
  prepared: AccountPreparedAnswer,
  onSigned?: () => void,
): Promise<OpOutcome> {
  if (prepared.kind === "condition") return prepared
  const s = await signHash(prepared)
  if (!s.ok) {
    void api.accountCancel(prepared.userOpHash).catch(() => undefined)
    return s.reason === "cancelled" ? { kind: "cancelled" } : { kind: "failed" }
  }
  onSigned?.()
  let out = await api.accountSubmit(prepared.userOpHash, s.value).catch(() => null)
  for (let i = 0; i < 40 && out?.kind === "sent"; i++) {
    await wait(1500)
    out = await api.accountState(prepared.userOpHash).catch(() => out)
  }
  if (!out) return { kind: "failed" }
  if (out.kind === "done") return { kind: "done" }
  if (out.kind === "condition") return out
  if (out.kind === "sent") return { kind: "slow" }
  return { kind: "failed" }
}
