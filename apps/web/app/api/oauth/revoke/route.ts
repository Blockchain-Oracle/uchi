import { OAUTH } from "@uchi/config"
import { endGrant, revokeToken } from "@uchi/services"
import { connection } from "next/server"
import { limited } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { OPEN_CORS, oauthError, preflight, readParams } from "@/lib/server/oauth"

/**
 * POST /api/oauth/revoke (RFC 7009): an app signs out. A refresh token ends the whole connection, and its allowance
 * stops on chain. Always 200, even for a token nobody knows.
 */
export async function POST(req: Request): Promise<Response> {
  await connection()
  if (limited(req, "oauth-token", OAUTH.requestsPerIpPerMinute))
    return oauthError("slow_down", "Too many requests. Wait a minute.", 429)
  const token = (await readParams(req))?.get("token")
  if (!token) return oauthError("invalid_request", "token is required")
  const { endedGrant } = await revokeToken(db(), token)
  if (endedGrant) await endGrant(db(), endedGrant)
  return new Response(null, { status: 200, headers: { ...OPEN_CORS, "cache-control": "no-store" } })
}

export const OPTIONS = preflight
