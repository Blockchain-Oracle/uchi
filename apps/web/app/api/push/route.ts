import {
  markPushAsked,
  pushPublicKey,
  removePushSubscription,
  savePushSubscription,
} from "@uchi/services"
import { z } from "zod"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

const PushRequest = z.union([
  z.object({
    endpoint: z.string().url().max(1000),
    keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
  }),
  z.object({ asked: z.literal(true) }),
])
const Unsubscribe = z.object({ endpoint: z.string().url().max(1000) })

/** The key browsers subscribe with. */
export async function GET(): Promise<Response> {
  return json({ publicKey: pushPublicKey() })
}

/** This browser's subscription, saved for the signed-in account; or, with `asked`, the offer was seen. */
export async function POST(req: Request): Promise<Response> {
  const b = await body(req, PushRequest)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  if ("asked" in b) await markPushAsked(db(), v)
  else await savePushSubscription(db(), v, b, req.headers.get("user-agent"))
  return json({ ok: true })
}

export async function DELETE(req: Request): Promise<Response> {
  const b = await body(req, Unsubscribe)
  if (b instanceof Response) return b
  const v = await viewer()
  if (!v) return problem(401, "signed-out")
  await removePushSubscription(db(), v, b.endpoint)
  return json({ ok: true })
}
