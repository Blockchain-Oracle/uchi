import { OAUTH } from "@uchi/config"
import { consentCookie, env, startAuthorization } from "@uchi/services"
import { connection } from "next/server"
import { limited } from "@/lib/server/api"
import { db } from "@/lib/server/db"

/**
 * GET /oauth/authorize: where an AI app sends someone to connect Uchi. A good request becomes a sign-in request and
 * a cookie tying it to this browser, then /connect; a bad one is explained there or sent back to a checked app.
 */
export async function GET(req: Request): Promise<Response> {
  await connection()
  const origin = env.appOrigin()
  const page = (query: string) =>
    new Response(null, {
      status: 303,
      headers: { location: `${origin}/connect?${query}`, "cache-control": "no-store" },
    })
  if (limited(req, "oauth-authorize", OAUTH.requestsPerIpPerMinute)) return page("error=busy")
  const outcome = await startAuthorization(db(), new URL(req.url).searchParams)
  if (outcome.kind === "page_error") return page(`error=${outcome.reason}`)
  if (outcome.kind === "redirect")
    return new Response(null, {
      status: 303,
      headers: { location: outcome.url, "cache-control": "no-store" },
    })
  const response = page(`request=${outcome.requestId}`)
  const secure = origin.startsWith("https://") ? "; Secure" : ""
  response.headers.append(
    "set-cookie",
    `${consentCookie(outcome.requestId)}=${outcome.requestId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(OAUTH.requestTtlMs / 1000)}${secure}`,
  )
  return response
}
