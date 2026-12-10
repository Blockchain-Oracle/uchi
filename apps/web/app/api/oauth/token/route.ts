import { OAUTH } from "@uchi/config"
import { endGrant, exchangeCode, refreshTokens } from "@uchi/services"
import { connection } from "next/server"
import { limited } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { oauthError, oauthJson, preflight, readParams } from "@/lib/server/oauth"

/**
 * POST /api/oauth/token: an app trades its code, or its refresh token, for tokens. A code or refresh token used
 * twice means it leaked: that connection ends, and its allowance stops on chain.
 */
export async function POST(req: Request): Promise<Response> {
  await connection()
  if (limited(req, "oauth-token", OAUTH.requestsPerIpPerMinute))
    return oauthError("slow_down", "Too many requests. Wait a minute.", 429)
  const params = await readParams(req)
  if (!params) return oauthError("invalid_request")
  const grantType = params.get("grant_type")
  if (grantType === "authorization_code") {
    const code = params.get("code")
    const clientId = params.get("client_id")
    const redirectUri = params.get("redirect_uri")
    const codeVerifier = params.get("code_verifier")
    if (!code || !clientId || !redirectUri || !codeVerifier)
      return oauthError(
        "invalid_request",
        "code, client_id, redirect_uri and code_verifier are required",
      )
    const r = await exchangeCode(db(), {
      code,
      clientId,
      redirectUri,
      codeVerifier,
      resource: params.get("resource"),
    })
    if (r.ok) return oauthJson(r.tokens)
    if (r.leaked) await endGrant(db(), r.leaked)
    return oauthError(r.error)
  }
  if (grantType === "refresh_token") {
    const refreshToken = params.get("refresh_token")
    if (!refreshToken) return oauthError("invalid_request", "refresh_token is required")
    const r = await refreshTokens(db(), { refreshToken, clientId: params.get("client_id") })
    if (r.ok) return oauthJson(r.tokens)
    if (r.leaked) await endGrant(db(), r.leaked)
    return oauthError(r.error)
  }
  return oauthError("unsupported_grant_type")
}

export const OPTIONS = preflight
