import {
  type AuthInfo,
  bearerAuthChallengeResponse,
  createMcpHandler,
  DEFAULT_MAX_REQUEST_BODY_SIZE,
  OAuthError,
  OAuthErrorCode,
  readRequestBody,
  verifyBearerToken,
} from "@modelcontextprotocol/server"
import { AGENT_SCOPES, MCP_LIMITS } from "@uchi/config"
import { agentCtx, mcpResource, resourceMetadataUrl, verifyAccessToken } from "@uchi/services"
import { connection } from "next/server"
import { limited } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { createUchiServer, needsSignIn, STATUS_TOOLS } from "@/lib/server/mcp/server"

/**
 * The MCP endpoint (https://mcp.uchipay.xyz/mcp; proxy.ts rewrites it here): Uchi's MCP server over streamable HTTP,
 * stateless, a fresh server per request. No cookie or session is read, so a page can't borrow anyone's sign-in through
 * it: the only identity is the bearer token the app sends. Sign-in is lazy: public tools work without one; a tool
 * that needs a connection answers 401 with the metadata address, which makes the app open /connect.
 */

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers":
    "authorization, content-type, accept, mcp-protocol-version, mcp-session-id, mcp-method, mcp-name, last-event-id",
  "access-control-expose-headers": "mcp-session-id, mcp-protocol-version, www-authenticate",
  "access-control-max-age": "86400",
}

function withCors(r: Response): Response {
  const headers = new Headers(r.headers)
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v)
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers })
}

const challenge = () => ({
  requiredScopes: [...AGENT_SCOPES],
  resourceMetadataUrl: resourceMetadataUrl(),
})

const verifier = {
  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const g = await verifyAccessToken(db(), token)
    if (!g)
      throw new OAuthError(OAuthErrorCode.InvalidToken, "This connection ended: connect Uchi again")
    return {
      token,
      clientId: g.clientId,
      scopes: g.scopes,
      expiresAt: g.expiresAt,
      resource: new URL(g.resource),
      extra: { grantId: g.grantId },
    }
  },
}

type Call = { name: string; args: unknown }

/** The request's tool calls, read from a copy of the body (single or batched). */
async function readCalls(req: Request): Promise<Call[]> {
  if (req.method !== "POST") return []
  const read = await readRequestBody(req.clone(), DEFAULT_MAX_REQUEST_BODY_SIZE).catch(() => null)
  if (!read || read.tooLarge) return []
  let body: unknown
  try {
    body = JSON.parse(read.text)
  } catch {
    return []
  }
  const messages = (Array.isArray(body) ? body : [body]) as ({
    method?: string
    params?: { name?: unknown; arguments?: unknown }
  } | null)[]
  return messages
    .filter((m) => m?.method === "tools/call" && typeof m.params?.name === "string")
    .map((m) => ({ name: m?.params?.name as string, args: m?.params?.arguments }))
}

const tooMany = () =>
  Response.json(
    {
      jsonrpc: "2.0",
      error: { code: -32000, message: "Too many requests. Wait a minute." },
      id: null,
    },
    { status: 429, headers: { "retry-after": "60" } },
  )

async function serve(req: Request): Promise<Response> {
  await connection()
  if (limited(req, "mcp-ip", MCP_LIMITS.perIp)) return tooMany()
  const calls = await readCalls(req)
  let authInfo: AuthInfo | undefined
  const header = req.headers.get("authorization")
  if (header) {
    try {
      authInfo = await verifyBearerToken(header, {
        verifier,
        expectedResource: new URL(mcpResource()),
        resourceMetadataUrl: resourceMetadataUrl(),
      })
    } catch (e) {
      return bearerAuthChallengeResponse(e, challenge())
    }
  } else if (calls.some((c) => needsSignIn(c.name, c.args))) {
    return bearerAuthChallengeResponse(
      new OAuthError(OAuthErrorCode.InvalidToken, "Connect Uchi to use this tool"),
      challenge(),
    )
  }
  const grantId = typeof authInfo?.extra?.grantId === "string" ? authInfo.extra.grantId : null
  const ctx = grantId ? await agentCtx(db(), grantId) : null
  if (grantId && !ctx)
    return bearerAuthChallengeResponse(
      new OAuthError(OAuthErrorCode.InvalidToken, "This connection ended: connect Uchi again"),
      challenge(),
    )
  const caller = grantId ? `grant:${grantId}` : "ip"
  const statusOnly = calls.length > 0 && calls.every((c) => STATUS_TOOLS.has(c.name))
  const bucket = statusOnly
    ? limited(req, `mcp-status:${caller}`, MCP_LIMITS.statusPerCaller)
    : grantId
      ? limited(
          new Request(req.url, { headers: { "x-forwarded-for": caller } }),
          "mcp-grant",
          MCP_LIMITS.perGrant,
        )
      : false
  if (bucket) return tooMany()
  const handler = createMcpHandler(() => createUchiServer({ ctx, caller }), {
    responseMode: "json",
    onerror: (e) => console.warn("[mcp]", e.message),
  })
  return handler.fetch(req, authInfo ? { authInfo } : undefined)
}

const handle = async (req: Request) => withCors(await serve(req))

export const GET = handle
export const POST = handle
export const DELETE = handle
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS })
