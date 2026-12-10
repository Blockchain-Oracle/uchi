/**
 * Paybeta over HTTPS (docs.paybeta.ng, read 10 Dec 2026). The key comes from the process's environment
 * (`PAYBETA_*`), never from files or logs. Every call has a timeout; a timeout or a network error is reported as
 * `null` so callers treat it as "nothing is known".
 */
import { PAYBETA_BASE_URL, PAYBETA_TIMEOUT_MS } from "@uchi/config"
import type { Answer } from "../vtpass/client.ts"

export type PaybetaEnv = { env: "sandbox" | "live"; apiKey: string }

export function paybetaEnvFrom(env: Record<string, string | undefined>): PaybetaEnv {
  const apiKey = env.PAYBETA_API_KEY
  if (!apiKey) throw new Error("PAYBETA_API_KEY is not set")
  return { env: env.PAYBETA_ENV === "live" ? "live" : "sandbox", apiKey }
}

export type PaybetaCategory = "airtime" | "data-bundle" | "cable" | "electricity" | "education"

export class PaybetaClient {
  readonly config: PaybetaEnv
  constructor(config: PaybetaEnv) {
    this.config = config
  }

  private async call(
    path: string,
    body: Record<string, unknown> | null,
    timeoutMs: number,
  ): Promise<Answer> {
    try {
      const res = await fetch(`${PAYBETA_BASE_URL[this.config.env]}${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "P-API-KEY": this.config.apiKey,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      })
      const text = await res.text()
      let parsed: unknown = null
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = null
      }
      return { status: res.status, body: parsed }
    } catch {
      return null
    }
  }

  balance() {
    return this.call("/v2/wallet/balance", null, PAYBETA_TIMEOUT_MS.read)
  }

  providers(category: PaybetaCategory) {
    return this.call(`/v2/${category}/providers`, null, PAYBETA_TIMEOUT_MS.read)
  }

  /**
   * The docs describe a GET with a JSON body (`{ "service": "mtn_data" }`), which fetch can't send; the query string
   * is tried instead and confirmed against the sandbox with the first key.
   */
  dataBundles(service: string) {
    return this.call(
      `/v2/data-bundle/list?service=${encodeURIComponent(service)}`,
      null,
      PAYBETA_TIMEOUT_MS.read,
    )
  }

  bouquets(service: string) {
    return this.call("/v2/cable/bouquet", { service }, PAYBETA_TIMEOUT_MS.read)
  }

  examTypes(service: string) {
    return this.call("/v2/education/list", { service }, PAYBETA_TIMEOUT_MS.read)
  }

  /** Whose meter it is: its sandbox answers late on purpose for one test number, so this waits longer than a read. */
  validateMeter(body: { service: string; meterNumber: string; meterType: "prepaid" | "postpaid" }) {
    return this.call("/v2/electricity/validate", body, PAYBETA_TIMEOUT_MS.validate)
  }

  validateSmartcard(body: { service: string; smartCardNumber: string }) {
    return this.call("/v2/cable/validate", body, PAYBETA_TIMEOUT_MS.validate)
  }

  /** One purchase; `path` is the product's purchase path, the body carries our own `reference`. */
  purchase(path: PaybetaPurchasePath, body: Record<string, unknown>) {
    return this.call(path, body, PAYBETA_TIMEOUT_MS.purchase)
  }

  /** The purchase with our `reference`: code 00 delivered, 01 pending, 02 failed, 99 not known. */
  query(reference: string) {
    return this.call("/v2/transaction/query", { reference }, PAYBETA_TIMEOUT_MS.query)
  }
}

export const PAYBETA_PURCHASE = {
  airtime: "/v2/airtime/purchase",
  data: "/v2/data-bundle/purchase",
  cable: "/v2/cable/purchase",
  electricity: "/v2/electricity/purchase",
  education: "/v2/education/purchase",
} as const
export type PaybetaPurchasePath = (typeof PAYBETA_PURCHASE)[keyof typeof PAYBETA_PURCHASE]
