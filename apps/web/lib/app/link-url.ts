/** A pay link's address: `/p/<id>` on the app's own host, `/app/p/<id>` anywhere else (localhost). */
export function linkUrl(id: string, prefix: "p" | "t" | "c" = "p"): string {
  if (typeof window === "undefined") return `/${prefix}/${id}`
  const { origin, host } = window.location
  return host.startsWith("app.") ? `${origin}/${prefix}/${id}` : `${origin}/app/${prefix}/${id}`
}
