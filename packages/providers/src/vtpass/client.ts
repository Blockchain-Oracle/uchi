/**
 * VTpass over HTTPS. Keys come from the process's environment (`VTPASS_*`), never from files or logs. Every call has
 * a timeout; a timeout or a network error is reported as `null` so callers treat it as "nothing is known".
 */
import { VTPASS_BASE_URL, VTPASS_TIMEOUT_MS } from "@uchi/config"

export type VtpassEnv = {
  env: "sandbox" | "live"
  apiKey: string
  publicKey: string
  secretKey: string
}

export function vtpassEnvFrom(env: Record<string, string | undefined>): VtpassEnv {
  const need = (name: string) => {
    const v = env[name]
    if (!v) throw new Error(`${name} is not set`)
    return v
  }
  const mode = env.VTPASS_ENV === "live" ? "live" : "sandbox"
  return {
    env: mode,
    apiKey: need("VTPASS_API_KEY"),
    publicKey: need("VTPASS_PUBLIC_KEY"),
    secretKey: need("VTPASS_SECRET_KEY"),
  }
}

/** What came back: the parsed JSON body and the HTTP status, or null when nothing came back in time. */
export type Answer = { status: number; body: unknown } | null

export class VtpassClient {
  readonly config: VtpassEnv
  constructor(config: VtpassEnv) {
    this.config = config
  }

  private get base() {
    return VTPASS_BASE_URL[this.config.env]
  }

  private async call(path: string, init: RequestInit, timeoutMs: number): Promise<Answer> {
    try {
      const res = await fetch(`${this.base}/${path}`, {
        ...init,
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

  private get(path: string, timeoutMs: number = VTPASS_TIMEOUT_MS.read) {
    return this.call(
      path,
      { headers: { "api-key": this.config.apiKey, "public-key": this.config.publicKey } },
      timeoutMs,
    )
  }

  private post(path: string, body: Record<string, unknown>, timeoutMs: number) {
    return this.call(
      path,
      {
        method: "POST",
        headers: {
          "api-key": this.config.apiKey,
          "secret-key": this.config.secretKey,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      },
      timeoutMs,
    )
  }

  services(identifier: string) {
    return this.get(`services?identifier=${encodeURIComponent(identifier)}`)
  }

  variations(serviceId: string) {
    return this.get(`service-variations?serviceID=${encodeURIComponent(serviceId)}`)
  }

  balance() {
    return this.get("balance")
  }

  verify(body: { serviceID: string; billersCode: string; type?: string }) {
    return this.post("merchant-verify", body, VTPASS_TIMEOUT_MS.verify)
  }

  pay(body: Record<string, unknown>) {
    return this.post("pay", body, VTPASS_TIMEOUT_MS.pay)
  }

  requery(requestId: string) {
    return this.post("requery", { request_id: requestId }, VTPASS_TIMEOUT_MS.requery)
  }
}
