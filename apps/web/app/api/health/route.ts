/** Liveness for Coolify and the Docker healthcheck. */
export function GET(): Response {
  return Response.json({ ok: true, commit: process.env.SOURCE_COMMIT ?? "local" })
}
