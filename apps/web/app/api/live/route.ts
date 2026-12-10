import type { StreamEvent } from "@uchi/api"
import { InvoiceId, LinkId } from "@uchi/api"
import { SSE_HEARTBEAT_MS } from "@uchi/config"
import {
  loadPayment,
  privatePayment,
  publicPayment,
  topics,
  viewInvoice,
  viewLink,
} from "@uchi/services"
import { problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { subscribe } from "@/lib/server/live"
import { meOf } from "@/lib/server/me"
import { actor, viewer } from "@/lib/server/session"

export const dynamic = "force-dynamic"

/**
 * Live updates (acceptance/S02.md D-S02-14): `?payment=<id>` (the payer's own, with the token), `?receipt=<slug>`
 * (anyone, the public view), `?link=<id>` (a pay link as this browser may see it) or `?account=1` (the signed-in
 * balance). A versioned snapshot on connect and after every
 * change, a heartbeat every 15 s, cleanup when the page goes.
 */
export async function GET(req: Request): Promise<Response> {
  const q = new URL(req.url).searchParams
  const v = await viewer()
  let topic: string
  let snapshot: () => Promise<StreamEvent | null>

  if (q.get("payment")) {
    const id = q.get("payment") ?? ""
    const first = await loadPayment(db(), { id })
    if (!v || !first || first.p.accountId !== v.accountId) return problem(404, "payment")
    topic = topics.payment(id)
    snapshot = async () => {
      const r = await loadPayment(db(), { id })
      return r ? { type: "payment", payment: privatePayment(r.p, r.q, r.signed) } : null
    }
  } else if (q.get("receipt")) {
    const slug = q.get("receipt") ?? ""
    const first = await loadPayment(db(), { slug })
    if (!first) return problem(404, "receipt")
    topic = topics.payment(first.p.id)
    snapshot = async () => {
      const r = await loadPayment(db(), { slug })
      return r ? { type: "payment", payment: publicPayment(r.p, r.q, r.signed) } : null
    }
  } else if (q.get("link")) {
    const id = q.get("link") ?? ""
    if (!LinkId.safeParse(id).success) return problem(404, "link")
    const who = await actor()
    if (!(await viewLink(db(), id, who))) return problem(404, "link")
    topic = topics.link(id)
    snapshot = async () => {
      const link = await viewLink(db(), id, who)
      return link ? { type: "link", link } : null
    }
  } else if (q.get("invoice")) {
    const id = q.get("invoice") ?? ""
    if (!InvoiceId.safeParse(id).success) return problem(404, "invoice")
    const who = await actor()
    if (!(await viewInvoice(db(), id, who))) return problem(404, "invoice")
    topic = topics.invoice(id)
    snapshot = async () => {
      const invoice = await viewInvoice(db(), id, who)
      return invoice ? { type: "invoice", invoice } : null
    }
  } else if (q.get("account") && v) {
    topic = topics.account(v.accountId)
    snapshot = async () => ({ type: "account", me: await meOf(v, true) })
  } else {
    return problem(400, "topic")
  }

  const enc = new TextEncoder()
  let unsubscribe: (() => void) | null = null
  let beat: ReturnType<typeof setInterval> | null = null
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let lastVersion = -1
      let closed = false
      const write = (text: string) => {
        if (closed) return
        try {
          controller.enqueue(enc.encode(text))
        } catch {
          closed = true
        }
      }
      const push = async () => {
        const e = await snapshot().catch(() => null)
        if (!e) return
        if (e.type === "payment") {
          if (e.payment.version <= lastVersion) return
          lastVersion = e.payment.version
        }
        write(`data: ${JSON.stringify(e)}\n\n`)
      }
      await push()
      unsubscribe = await subscribe(topic, () => void push())
      beat = setInterval(() => write(": ping\n\n"), SSE_HEARTBEAT_MS)
      req.signal.addEventListener("abort", () => {
        closed = true
        if (beat) clearInterval(beat)
        unsubscribe?.()
        try {
          controller.close()
        } catch {
          // already closed
        }
      })
    },
    cancel() {
      if (beat) clearInterval(beat)
      unsubscribe?.()
    },
  })
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  })
}
