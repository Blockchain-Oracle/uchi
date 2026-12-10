import { heldShare } from "@uchi/services"
import { problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { currentDevice } from "@/lib/server/session"

/**
 * The share this browser holds, or the answer for one it doesn't (pre-mortem #10: the holder is a principal of its
 * own, never an account; every holder route starts here).
 */
export async function held(ctx: { params: Promise<{ share: string }> }) {
  const { share } = await ctx.params
  const h = await heldShare(db(), share, await currentDevice())
  return h ?? problem(404, "share")
}
