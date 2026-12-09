/** A small fetch client for Lithic's REST API. The key is the account's API key, sent as it is. */
import { LITHIC_API, type LithicEnv } from "@uchi/config"

export class LithicError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export type Lithic = <T>(method: string, path: string, body?: unknown) => Promise<T>

export function lithic(key: string, env: LithicEnv = "sandbox", timeoutMs = 10_000): Lithic {
  const base = LITHIC_API[env]
  return async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: key,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const text = await res.text()
    // never echo a body back into an error: a card's details can be in it
    if (!res.ok)
      throw new LithicError(res.status, `lithic ${method} ${path.split("?")[0]} ${res.status}`)
    return (text ? JSON.parse(text) : null) as T
  }
}

/** The secret that signs approval requests (one per account). */
export async function approvalSecret(call: Lithic): Promise<string> {
  const r = await call<{ secret: string }>("GET", "/auth_stream/secret")
  return r.secret
}
