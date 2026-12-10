import "server-only"
import { env } from "@uchi/services"
import type { z } from "zod"

export const json = (body: unknown, status = 200) =>
  new Response(
    JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
    {
      status,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    },
  )

export const problem = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  json({ error, ...extra }, status)

/**
 * POSTs come only from our own pages (the app and the site): anything else is refused. A local dev server's origin
 * counts only outside production (S00 review: a page on someone's localhost must not reach the live API).
 */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin")
  if (!origin) return false
  if (origin === env.appOrigin() || origin === env.siteOrigin()) return true
  return process.env.NODE_ENV !== "production" && origin.startsWith("http://localhost:")
}

export async function body<T extends z.ZodType>(
  req: Request,
  schema: T,
): Promise<z.infer<T> | Response> {
  if (!sameOrigin(req)) return problem(403, "origin")
  const raw = await req.json().catch(() => null)
  const parsed = schema.safeParse(raw)
  if (!parsed.success) return problem(400, "invalid", { issues: parsed.error.issues.slice(0, 5) })
  return parsed.data
}

const buckets = new Map<string, { tokens: number; at: number }>()
/** A small per-address limit (tokens refill at `perMinute`), kept in this process. */
export function limited(req: Request, name: string, perMinute: number): boolean {
  const who = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local"
  const key = `${name}:${who}`
  const now = Date.now()
  const b = buckets.get(key) ?? { tokens: perMinute, at: now }
  b.tokens = Math.min(perMinute, b.tokens + ((now - b.at) / 60_000) * perMinute)
  b.at = now
  if (b.tokens < 1) {
    buckets.set(key, b)
    return true
  }
  b.tokens -= 1
  buckets.set(key, b)
  if (buckets.size > 10_000) buckets.clear()
  return false
}
