import { STICKER_LIMITS } from "@uchi/config"
import { contactPhoneOf, makeSticker } from "@uchi/services"
import { z } from "zod"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

const Make = z.object({
  savedBillId: z.uuid(),
  label: z.string().trim().min(1).max(STICKER_LIMITS.labelMax),
  madeBy: z.string().trim().min(1).max(STICKER_LIMITS.madeByMax),
  presetKobo: z
    .string()
    .regex(/^\d{1,12}$/)
    .nullable()
    .default(null),
  phone: z
    .string()
    .regex(/^\d{11}$/)
    .nullable()
    .default(null),
})

/** The phone the token is texted to, prefilled from the account. */
export async function GET(): Promise<Response> {
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  return json({ phone: await contactPhoneOf(db(), v.accountId) })
}

/** Make a tap sticker on a saved bill. */
export async function POST(req: Request): Promise<Response> {
  const b = await body(req, Make)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  const r = await makeSticker(db(), v.accountId, {
    savedBillId: b.savedBillId,
    label: b.label,
    madeBy: b.madeBy,
    presetKobo: b.presetKobo && BigInt(b.presetKobo) > 0n ? BigInt(b.presetKobo) : null,
    phone: b.phone,
  })
  if (!r) return problem(404, "bill")
  return json(r)
}
