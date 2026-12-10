"use client"
import { clock, dateTime } from "@/lib/app/format"
import { useHydrated } from "@/lib/app/hydrated"

/**
 * A time on a page the server renders. The server (UTC) can't know the viewer's clock, and hydration keeps the
 * server's text, so the time is written only once hydrated (a dash until then), like the receipt's.
 */
export function When({ at, only }: { at: string; only?: "clock" }) {
  const hydrated = useHydrated()
  return <time dateTime={at}>{hydrated ? (only === "clock" ? clock(at) : dateTime(at)) : "—"}</time>
}
