/**
 * Uchi's card gateway: Lithic asks it whether to approve each purchase, and it answers only after the hold is
 * mined on Aevum (or declines, with the reason). It runs on its own so that nothing else (a web deploy, a busy
 * queue) can pause a purchase. It answers under `CARD_GATEWAY_PREFIX` on the app's host, with or without the prefix
 * (the proxy may strip it). Card numbers never pass through here.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { CARD_GATEWAY_PORT, CARD_GATEWAY_PREFIX, type LithicEnv } from "@uchi/config"
import { approvalSecret, checkSignature, lithic } from "@uchi/issuers"

const log = (msg: string, extra: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), msg, ...extra }))

const need = (name: string) => {
  const v = process.env[name]
  if (!v) throw new Error(`${name} is not set`)
  return v
}

const env = (process.env.LITHIC_ENV ?? "sandbox") as LithicEnv
const call = lithic(need("LITHIC_API_KEY"), env)
let secret: string | null = null
async function loadSecret() {
  try {
    secret = await approvalSecret(call)
    log("secret", { loaded: true })
  } catch (e) {
    log("secret", { loaded: false, error: e instanceof Error ? e.message : String(e) })
  }
}
await loadSecret()

/** What Lithic sends, as far as the gateway reads it. */
type ApprovalRequest = {
  token: string
  status: string
  amount?: number
  amounts?: { cardholder?: { amount: number }; hold?: { amount: number } }
  card?: { token: string; last_four?: string; memo?: string }
  merchant?: { mcc?: string; descriptor?: string }
}

/** The answer Lithic reads: the request's token and a result code. */
const answer = (token: string, result: string) => ({ token, result })

const answers = new Map<string, ReturnType<typeof answer>>()

async function readBody(req: IncomingMessage): Promise<string> {
  let body = ""
  for await (const chunk of req) body += chunk
  return body
}

const send = (res: ServerResponse, status: number, body: unknown) =>
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body))

async function authorize(req: IncomingMessage, res: ServerResponse) {
  const t0 = performance.now()
  const raw = await readBody(req)
  if (!secret) await loadSecret()
  const check = secret
    ? checkSignature(
        secret,
        {
          id: req.headers["webhook-id"] as string | undefined,
          timestamp: req.headers["webhook-timestamp"] as string | undefined,
          signature: req.headers["webhook-signature"] as string | undefined,
        },
        raw,
      )
    : ({ ok: false, why: "missing" } as const)
  if (!check.ok) {
    log("authorize refused", { why: check.why })
    return send(res, 401, { error: "signature" })
  }
  const m = JSON.parse(raw) as ApprovalRequest
  // Lithic may ask twice: the same request gets the same answer
  const known = answers.get(m.token)
  if (known) return send(res, 200, known)
  // no card is Uchi's yet: every request on the shared account is declined without a hold
  const a = answer(m.token, "UNAUTHORIZED_MERCHANT")
  answers.set(m.token, a)
  send(res, 200, a)
  log("authorize", {
    request: m.token,
    status: m.status,
    card: m.card?.token,
    amount: m.amounts?.cardholder?.amount ?? m.amount,
    mcc: m.merchant?.mcc,
    result: a.result,
    why: "not a Uchi card",
    ms: Math.round(performance.now() - t0),
  })
}

createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0]?.replace(CARD_GATEWAY_PREFIX, "") || "/"
  if (req.method === "GET" && path === "/health")
    return send(res, 200, {
      ok: true,
      secret: secret !== null,
      commit: process.env.SOURCE_COMMIT ?? "dev",
    })
  if (req.method === "POST" && path === "/authorize")
    return void authorize(req, res).catch((e) => {
      log("authorize failed", { error: e instanceof Error ? e.message : String(e) })
      if (!res.headersSent) send(res, 500, { error: "gateway" })
    })
  send(res, 404, { error: "not found" })
}).listen(Number(process.env.PORT ?? CARD_GATEWAY_PORT), () => log("listening", { env }))
