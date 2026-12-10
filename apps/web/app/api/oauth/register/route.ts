import { AGENT_SCOPES, OAUTH } from "@uchi/config"
import { registerClient } from "@uchi/services"
import { connection } from "next/server"
import { db } from "@/lib/server/db"
import { oauthError, oauthJson, preflight } from "@/lib/server/oauth"

const hourly = new Map<string, { n: number; from: number }>()
/** Registrations are counted per address per hour (a separate, slower bucket than sign-ins). */
function tooMany(req: Request): boolean {
  const who = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local"
  const now = Date.now()
  const b = hourly.get(who)
  if (!b || now - b.from > 3_600_000) {
    hourly.set(who, { n: 1, from: now })
    if (hourly.size > 10_000) hourly.clear()
    return false
  }
  b.n += 1
  return b.n > OAUTH.registrationsPerIpPerHour
}

/**
 * POST /api/oauth/register (RFC 7591): for AI apps that don't publish a client metadata document. Public clients
 * only; /connect shows them as unverified.
 */
export async function POST(req: Request): Promise<Response> {
  await connection()
  if (tooMany(req)) return oauthError("slow_down", "Too many registrations. Try again later.", 429)
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!raw || typeof raw !== "object")
    return oauthError("invalid_client_metadata", "Send the client metadata as JSON")
  const r = await registerClient(db(), raw)
  if (!r.ok) return oauthError(r.error, r.description)
  return oauthJson(
    {
      client_id: r.client.clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: r.client.name,
      redirect_uris: r.client.redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: AGENT_SCOPES.join(" "),
    },
    201,
  )
}

export const OPTIONS = preflight
