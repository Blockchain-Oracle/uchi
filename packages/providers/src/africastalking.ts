/**
 * Africa's Talking airtime over HTTPS (research/providers.md §9; developers.africastalking.com/docs/airtime). Keys
 * come from the process's environment (`AFRICASTALKING_*`), never from files or logs. A timeout or a network error
 * is `null`: nothing is known.
 *
 * `send` answers each number `Sent` (handed to the network, not yet delivered) or `Failed` (nothing sent). The outcome
 * arrives by the status callback (`Success` or `Failed`); `query/transaction/find` is the check.
 */
import { AFRICASTALKING_BASE_URL, AFRICASTALKING_TIMEOUT_MS } from "@uchi/config"
import { type Delivery, koboFromProvider, type ProviderOutcome } from "@uchi/core"
import type { Answer } from "./vtpass/client.ts"

export type AfricasTalkingEnv = { env: "sandbox" | "live"; username: string; apiKey: string }

export function africasTalkingEnvFrom(env: Record<string, string | undefined>): AfricasTalkingEnv {
  const need = (name: string) => {
    const v = env[name]
    if (!v) throw new Error(`${name} is not set`)
    return v
  }
  return {
    env: env.AFRICASTALKING_ENV === "live" ? "live" : "sandbox",
    username: need("AFRICASTALKING_USERNAME"),
    apiKey: need("AFRICASTALKING_API_KEY"),
  }
}

/** The product name a delivery from Africa's Talking carries (it names none; ours, so the check compares like). */
export const AT_PRODUCT_NAME = "Airtime"

export class AfricasTalkingClient {
  readonly config: AfricasTalkingEnv
  constructor(config: AfricasTalkingEnv) {
    this.config = config
  }

  private async call(path: string, init: RequestInit, timeoutMs: number): Promise<Answer> {
    try {
      const res = await fetch(`${AFRICASTALKING_BASE_URL[this.config.env]}${path}`, {
        ...init,
        headers: { ...init.headers, apiKey: this.config.apiKey, accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      })
      const text = await res.text()
      let body: unknown = null
      try {
        body = JSON.parse(text)
      } catch {
        body = null
      }
      return { status: res.status, body }
    } catch {
      return null
    }
  }

  /** Sends the saved body; `idempotencyKey` is our request id, so a repeat is refused, never sent twice. */
  send(body: Record<string, unknown>, idempotencyKey: string) {
    return this.call(
      "/version1/airtime/send",
      {
        method: "POST",
        headers: { "content-type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({ username: this.config.username, ...body }),
      },
      AFRICASTALKING_TIMEOUT_MS.send,
    )
  }

  find(transactionId: string) {
    const q = new URLSearchParams({ username: this.config.username, transactionId })
    return this.call(
      `/query/transaction/find?${q}`,
      { method: "GET" },
      AFRICASTALKING_TIMEOUT_MS.find,
    )
  }
}

type SendEntry = {
  phoneNumber?: string
  amount?: string
  status?: string
  requestId?: string
  errorMessage?: string
}

/** "KES 100.0000" → 10000 (hundredths of the currency); null when it isn't one. */
export function atMinor(value: unknown): bigint | null {
  if (typeof value !== "string") return null
  const m = /^[A-Z]{3}\s+([\d,.]+)$/.exec(value.trim())
  if (!m?.[1]) return null
  try {
    return koboFromProvider(m[1])
  } catch {
    return null
  }
}

const failed = (message: string): ProviderOutcome => ({
  kind: "failed",
  code: message.slice(0, 80),
  reason: /limit/i.test(message)
    ? "above_maximum"
    : /invalid/i.test(message)
      ? "rejected"
      : "biller_failed",
})

/** What `send` said, and Africa's Talking's id for it when it was `Sent`. */
export function atSendOutcome(answer: Answer): { outcome: ProviderOutcome; ref: string | null } {
  if (!answer || answer.status >= 500) return { outcome: { kind: "no_answer" }, ref: null }
  const body = answer.body as { errorMessage?: string; responses?: SendEntry[] } | null
  const entry = body?.responses?.[0]
  if (!entry) {
    // the whole request was refused (a 4xx with no entries): nothing was sent
    if (answer.status >= 400)
      return { outcome: failed(body?.errorMessage ?? `HTTP ${answer.status}`), ref: null }
    return { outcome: { kind: "no_answer" }, ref: null }
  }
  if (entry.status === "Sent" && entry.requestId && entry.requestId !== "None")
    return { outcome: { kind: "pending" }, ref: entry.requestId }
  if (entry.status === "Failed")
    return { outcome: failed(entry.errorMessage ?? "Failed"), ref: null }
  return { outcome: { kind: "no_answer" }, ref: null }
}

/** A terminal status (from the callback or `find`) as an outcome; `pending` for anything not final yet. */
export function atStatusOutcome(
  status: unknown,
  d: { requestId: string; ref: string; phone: string; value?: unknown; expectedKobo: bigint },
): ProviderOutcome {
  if (status === "Success") {
    const delivery: Delivery = {
      requestId: d.requestId,
      productName: AT_PRODUCT_NAME,
      uniqueElement: d.phone,
      grossKobo: atMinor(d.value) ?? d.expectedKobo,
      quantity: 1,
      reference: d.ref,
      secrets: {},
    }
    return { kind: "delivered", delivery }
  }
  if (status === "Failed") return { kind: "failed", code: "Failed", reason: "biller_failed" }
  return { kind: "pending" }
}

/** `find`'s answer: `{status}`; a refusal or nothing back is "nothing known". */
export function atFindStatus(answer: Answer): unknown {
  if (!answer || answer.status >= 400) return null
  return (answer.body as { status?: unknown } | null)?.status ?? null
}
