import { APP_ORIGIN } from "@uchi/config"
import { useSyncExternalStore } from "react"

/**
 * A pay link's or sticker's address: `/p/<id>` on the app's own host, `/app/p/<id>` anywhere else (localhost). The
 * server writes the app's public address, never a bare path (a QR of `/p/<id>` would open nothing).
 */
export function linkUrl(id: string, prefix: "p" | "t" | "c" | "i" = "p"): string {
  if (typeof window === "undefined") return `${APP_ORIGIN}/${prefix}/${id}`
  const { origin, host } = window.location
  return host.startsWith("app.") ? `${origin}/${prefix}/${id}` : `${origin}/app/${prefix}/${id}`
}

const still = () => () => {}

/** The same address in a component: the server's during hydration, then this browser's (no mismatch, no flash). */
export function useLinkUrl(id: string, prefix: "p" | "t" | "c" | "i" = "p"): string {
  return useSyncExternalStore(
    still,
    () => linkUrl(id, prefix),
    () => `${APP_ORIGIN}/${prefix}/${id}`,
  )
}
