import { STICKER_LIMITS } from "@uchi/config"
import { tapLink } from "@uchi/services"
import { z } from "zod"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { actor } from "@/lib/server/session"

const Tap = z.object({
  kobo: z
    .string()
    .regex(/^\d{1,12}$/)
    .optional(),
  plan: z.string().min(1).max(80).optional(),
})

/** A tap on a sticker starts a payment: the link it pays through, priced and name-checked now. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const b = await body(req, Tap)
  if (b instanceof Response) return b
  if (limited(req, "tap", STICKER_LIMITS.tapsPerMinute)) return problem(429, "slow-down")
  const { id } = await ctx.params
  const r = await tapLink(
    db(),
    id,
    { kobo: b.kobo ? BigInt(b.kobo) : undefined, plan: b.plan },
    await actor(),
  )
  if (!r) return problem(404, "sticker")
  return json(r)
}
