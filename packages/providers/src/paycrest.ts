/** Paycrest's public naira rate for a dollar: what turning dollars into naira really pays (providers.md §4.3). */
import { PAYCREST_RATE_URL, PAYCREST_TIMEOUT_MS } from "@uchi/config"
import { parseRate, type Rate } from "@uchi/core"

export type RateReading = { rate: Rate; source: "paycrest"; at: Date }

export async function readNgnRate(now: () => Date = () => new Date()): Promise<RateReading | null> {
  try {
    const res = await fetch(PAYCREST_RATE_URL, { signal: AbortSignal.timeout(PAYCREST_TIMEOUT_MS) })
    if (!res.ok) return null
    const body = (await res.json()) as { status?: string; data?: unknown }
    if (typeof body.data !== "string" && typeof body.data !== "number") return null
    return { rate: parseRate(String(body.data)), source: "paycrest", at: now() }
  } catch {
    return null
  }
}
