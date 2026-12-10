import { timingSafeEqual } from "node:crypto"
import { atCallback } from "@uchi/services"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"

/**
 * Africa's Talking's airtime status callback (Airtime → Callback URLs → Status), on a path that carries our secret:
 * nobody else can mark a send delivered (acceptance/S06.md, Codex #15). The body is JSON or a form; it is kept on the
 * attempt it names and the payment's fulfilment settles it.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ secret: string }> },
): Promise<Response> {
  const want = process.env.AFRICASTALKING_CALLBACK_SECRET
  const got = (await params).secret
  if (!want || Buffer.byteLength(got) !== Buffer.byteLength(want)) return problem(404, "not-found")
  if (!timingSafeEqual(Buffer.from(got), Buffer.from(want))) return problem(404, "not-found")

  const type = req.headers.get("content-type") ?? ""
  let body: Record<string, unknown> = {}
  try {
    body = type.includes("json")
      ? ((await req.json()) as Record<string, unknown>)
      : Object.fromEntries(new URLSearchParams(await req.text()))
  } catch {
    return problem(400, "invalid")
  }
  await atCallback(db(), body)
  // Africa's Talking only needs a 200; an id we don't know is answered the same
  return json({ ok: true })
}
