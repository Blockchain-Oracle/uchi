/**
 * An auto top-up run's checks once its price is read (acceptance/S06.md C5). The worker reads the price, the
 * allowance's room on Aevum and the balance; these decide what each answer means, and when to look again. Pure, so the
 * order and the clocks are tested.
 */
import { AUTO_LIMITS } from "@uchi/config"
import { sameName } from "./links.ts"
import { lagosDate } from "./schedule.ts"

const DAY_MS = 86_400_000

/** The biller or the rate couldn't be read: an hour later, then the next day; after that, null (the next date). */
export function billerRetryAt(retries: number, now: number): number | null {
  if (retries >= AUTO_LIMITS.billerRetries) return null
  return now + (retries === 0 ? AUTO_LIMITS.billerRetryMs : DAY_MS)
}

/** The holder's name moved since the bill was saved (both known, and not the same holder): the run pauses. */
export const nameMoved = (saved: string | null, fresh: string | null): boolean =>
  !!saved && !!fresh && !sameName(saved, fresh)

/**
 * Over the allowance's limits: null when the price fits; otherwise the time the next date is looked for from (the
 * period's end on Aevum, never before this run's own date). A price over the per-spend limit waits the same way.
 * `room` is null when Aevum couldn't be read: the contract still refuses an over-limit spend.
 */
export function capWaitFrom(
  usd: bigint,
  maxPerSpend: bigint,
  room: { left: bigint; periodEndMs: number } | null,
  slot: number,
  now: number,
): number | null {
  if (usd <= maxPerSpend && (!room || room.left >= usd)) return null
  return Math.max(room ? room.periodEndMs : now, slot)
}

/** Too few dollars: tried again in a few minutes while it is still the run's Lagos day; else null (the next date). */
export function balanceRetryAt(slot: number, now: number): number | null {
  const at = now + AUTO_LIMITS.balanceRetryMs
  return lagosDate(at) === lagosDate(slot) ? at : null
}
