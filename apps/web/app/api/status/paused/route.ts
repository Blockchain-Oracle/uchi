import { payingPaused } from "@uchi/services"
import { json } from "@/lib/server/api"
import { db } from "@/lib/server/db"

/** Is paying paused now (the operator's switch or the contract's own pause)? The app's banner asks every minute. */
export async function GET(): Promise<Response> {
  const s = await payingPaused(db()).catch(() => null)
  return json(s ? { paused: s.paused, reason: s.reason } : { paused: false, reason: null })
}
