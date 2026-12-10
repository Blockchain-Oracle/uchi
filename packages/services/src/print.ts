/**
 * PDFs (D-S06b-10): Gotenberg 8 (headless Chromium, its own internal app) prints our own print routes, so the PDF is
 * the same `InvoicePaper` the page shows. A print route opens only with a token made here for that one document,
 * good for 2 minutes: HMAC-SHA256 under a key derived from SECRETS_KEY.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import { env, need } from "./env.ts"

const TTL_MS = 2 * 60_000
let printKey: Buffer | null = null
const key = () => {
  if (!printKey)
    printKey = createHash("sha256").update(`uchi-print-v1:${env.secretsKey()}`).digest()
  return printKey
}
const mac = (doc: string, exp: number) =>
  createHmac("sha256", key()).update(`${doc}:${exp}`).digest("base64url")

/** A token for one document ("invoice:K7P2QX", "statement:<account>:2026-12"). */
export function printToken(doc: string, now = Date.now()): string {
  const exp = now + TTL_MS
  return `${exp}.${mac(doc, exp)}`
}

export function checkPrintToken(token: string | undefined, doc: string, now = Date.now()): boolean {
  const [e, sig] = (token ?? "").split(".")
  const exp = Number(e)
  if (!sig || !Number.isFinite(exp) || exp < now || exp > now + TTL_MS) return false
  const want = Buffer.from(mac(doc, exp))
  const got = Buffer.from(sig)
  return want.length === got.length && timingSafeEqual(want, got)
}

/** "letter" for the US and Canada, A4 everywhere else (from the reader's language). */
export function paperSizeFor(acceptLanguage: string | null): "a4" | "letter" {
  const first = (acceptLanguage ?? "").split(",")[0]?.trim().toLowerCase() ?? ""
  return /^[a-z]{2}-(us|ca)\b/.test(first) ? "letter" : "a4"
}

/**
 * Prints a page of ours to PDF. The page sets its own size with `@page`; Gotenberg waits until the page says it's
 * ready (fonts loaded), and refuses to print an error page.
 */
export async function renderPdf(path: string): Promise<Uint8Array> {
  const form = new FormData()
  form.set("url", `${env.appOrigin()}${path}`)
  form.set("preferCssPageSize", "true")
  form.set("printBackground", "true")
  form.set("emulatedMediaType", "print")
  form.set("skipNetworkIdleEvent", "false")
  form.set("waitForExpression", "window.__printReady === true")
  form.set("failOnHttpStatusCodes", "[499,599]")
  const res = await fetch(`${need("GOTENBERG_URL")}/forms/chromium/convert/url`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(25_000),
  })
  if (!res.ok) throw new Error(`printer answered ${res.status}`)
  return new Uint8Array(await res.arrayBuffer())
}
