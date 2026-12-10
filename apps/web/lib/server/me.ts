import "server-only"
import type { Me } from "@uchi/api"
import {
  balanceOf,
  cardHeldOf,
  ensureStarter,
  heldOf,
  passkeysOf,
  starterState,
  type Viewer,
} from "@uchi/services"
import { db } from "./db"

const cache = new Map<string, { at: number; balance: bigint; held: bigint; cardHeld: bigint }>()

/** The signed-in account: balances read on chain (a few seconds' cache), never summed from the index. */
export async function meOf(v: Viewer | null, fresh = false): Promise<Me> {
  if (!v) return { signedIn: false }
  let c = cache.get(v.address)
  let unreadable = false
  if (!c || fresh || Date.now() - c.at > 3_000) {
    try {
      const [balance, held, cardHeld] = await Promise.all([
        balanceOf(v.address),
        heldOf(v.address),
        cardHeldOf(v.address),
      ])
      c = { at: Date.now(), balance, held, cardHeld }
      cache.set(v.address, c)
    } catch {
      // the chain didn't answer: the app says so, with the last value it read and when
      unreadable = true
    }
  }
  let starter = await starterState(db(), v.accountId)
  if (starter === "none") {
    // the pool was empty when this account was made: it gets its grant once the treasury is refilled
    const [key] = await passkeysOf(db(), v.accountId)
    starter = key ? await ensureStarter(db(), v.accountId, key.credentialId) : "empty"
  }
  return {
    signedIn: true,
    address: v.address,
    balance: unreadable || !c ? null : c.balance.toString(),
    balanceAt: c ? new Date(c.at).toISOString() : null,
    lastBalance: c ? c.balance.toString() : null,
    heldUsd: c ? (c.held + c.cardHeld).toString() : "0",
    heldBillsUsd: c ? c.held.toString() : "0",
    heldCardUsd: c ? c.cardHeld.toString() : "0",
    starter,
    displayName: v.displayName ?? null,
    pushAsked: !!v.pushAskedAt,
  }
}
