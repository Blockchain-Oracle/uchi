/**
 * Uchi's card gateway: Lithic asks it whether to approve each purchase, and it answers only after the hold is
 * mined on Aevum (or declines, with the reason). It runs on its own so that nothing else (a web deploy, a busy
 * queue) can pause a purchase. It answers under `CARD_GATEWAY_PREFIX` on the app's host, with or without the prefix
 * (the proxy may strip it). Card numbers never pass through here.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { aevum } from "@uchi/chain"
import { AEVUM_RPC_URL, CARD_GATEWAY_PORT, CARD_GATEWAY_PREFIX, type LithicEnv } from "@uchi/config"
import { makeDb } from "@uchi/db"
import { approvalSecret, checkSignature, lithic } from "@uchi/issuers"
import { need } from "@uchi/services"
import { createPublicClient, type Hex, http, type PublicClient } from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { type ApprovalRequest, decide, type Gateway } from "./decide.ts"
import { Relayers } from "./relayers.ts"

const log = (msg: string, extra: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), msg, ...extra }))

const env = (process.env.LITHIC_ENV ?? "sandbox") as LithicEnv
const call = lithic(need("LITHIC_API_KEY"), env)
need("CARD_KEY_MASTER")
const { db } = makeDb(need("DATABASE_URL"), { max: 6, applicationName: "uchi-gateway" })

// one client kept warm: a cold first call costs about 0.4 s (research/cards.md §8)
const client = createPublicClient({
  chain: aevum,
  transport: http(process.env.AEVUM_RPC_URL || AEVUM_RPC_URL, { retryCount: 0, timeout: 3_000 }),
}) as PublicClient

let clockOffsetS = 0
async function warm() {
  try {
    const block = await client.getBlock({ blockTag: "latest" })
    clockOffsetS = Number(block.timestamp) - Math.floor(Date.now() / 1000)
  } catch (e) {
    log("warm failed", { error: e instanceof Error ? e.message.slice(0, 120) : String(e) })
  }
}
await warm()
setInterval(() => void warm(), 10_000)

const relayers = await Relayers.start(
  client,
  [1, 2, 3, 4].map((n) => ({
    name: `card-relayer-${n}`,
    account: privateKeyToAccount(need(`CARD_RELAYER_${n}_KEY`) as Hex),
  })),
)
log("relayers", { lanes: relayers.lanes.map((l) => ({ name: l.name, nonce: l.nonce })) })

const g: Gateway = {
  db,
  client,
  relayers,
  clockOffsetS: () => clockOffsetS,
  sandbox: env === "sandbox",
}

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

async function readBody(req: IncomingMessage): Promise<string> {
  let body = ""
  for await (const chunk of req) body += chunk
  return body
}

const send = (res: ServerResponse, status: number, body: unknown) =>
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body))

async function authorize(req: IncomingMessage, res: ServerResponse) {
  const arrivedAt = performance.now()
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
  const o = await decide(g, m, arrivedAt).catch((e: unknown) => {
    log("decide failed", {
      request: m.token,
      error: e instanceof Error ? e.message.slice(0, 200) : String(e),
    })
    // never approve on an error: decline, and say nothing was taken
    return { answer: { token: m.token, result: "INSUFFICIENT_FUNDS" }, why: "gateway error" }
  })
  send(res, 200, o.answer)
  log("authorize", {
    request: m.token,
    status: m.status,
    card: m.card?.token,
    cents: m.amounts?.cardholder?.amount ?? m.amount,
    mcc: m.merchant?.mcc,
    result: o.answer.result,
    why: o.why,
    purchase: "purchaseId" in o ? o.purchaseId : undefined,
    hold: "holdTx" in o ? o.holdTx : undefined,
    ms: Math.round(performance.now() - arrivedAt),
  })
}

createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0]?.replace(CARD_GATEWAY_PREFIX, "") || "/"
  if (req.method === "GET" && path === "/health")
    return send(res, 200, {
      ok: true,
      secret: secret !== null,
      lanes: relayers.lanes.filter((l) => !l.stuck).length,
      commit: process.env.SOURCE_COMMIT ?? "dev",
    })
  if (req.method === "POST" && path === "/authorize")
    return void authorize(req, res).catch((e) => {
      log("authorize failed", { error: e instanceof Error ? e.message : String(e) })
      if (!res.headersSent) send(res, 500, { error: "gateway" })
    })
  send(res, 404, { error: "not found" })
}).listen(Number(process.env.PORT ?? CARD_GATEWAY_PORT), () => log("listening", { env }))
