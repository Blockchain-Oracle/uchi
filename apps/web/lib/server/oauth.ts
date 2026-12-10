import "server-only"
import { consentCookie, oauthIssuer } from "@uchi/services"
import { cookies } from "next/headers"
import type { z } from "zod"
import { problem } from "./api"

/** AI apps call the OAuth endpoints from anywhere, some from a browser; nothing here rides on cookies. */
export const OPEN_CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, mcp-protocol-version",
  "access-control-max-age": "86400",
}

export const preflight = () => new Response(null, { status: 204, headers: OPEN_CORS })

export const oauthJson = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { ...OPEN_CORS, "cache-control": "no-store", pragma: "no-cache" },
  })

export const oauthError = (error: string, description?: string, status = 400) =>
  oauthJson(description ? { error, error_description: description } : { error }, status)

export const publicJson = (body: unknown) =>
  Response.json(body, { headers: { ...OPEN_CORS, "cache-control": "public, max-age=300" } })

/** Token and revocation requests are form-encoded; some clients send JSON, so both are read. */
export async function readParams(req: Request): Promise<URLSearchParams | null> {
  const type = req.headers.get("content-type") ?? ""
  try {
    if (type.includes("application/json")) {
      const raw = (await req.json()) as Record<string, unknown>
      return new URLSearchParams(Object.entries(raw).map(([k, v]) => [k, String(v)]))
    }
    return new URLSearchParams(await req.text())
  } catch {
    return null
  }
}

/**
 * The connect page's own calls carry a sign-in request: they must come from the app's page, in the browser that
 * started that sign-in (the cookie /oauth/authorize set for it; Codex #2). Calls about a connection already made
 * (Change, Stop) carry no request and are checked by the session alone.
 */
export async function consentCall<S extends z.ZodType<{ requestId?: string | undefined }>>(
  req: Request,
  schema: S,
): Promise<z.infer<S> | Response> {
  const origin = req.headers.get("origin")
  const local = process.env.NODE_ENV !== "production" && origin?.startsWith("http://localhost:")
  if (origin !== oauthIssuer() && !local) return problem(403, "origin")
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return problem(400, "invalid")
  const data = parsed.data
  if (data.requestId) {
    const jar = await cookies()
    if (jar.get(consentCookie(data.requestId))?.value !== data.requestId)
      return problem(403, "wrong-browser")
  }
  return data
}
