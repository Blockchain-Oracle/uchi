import { clock, dateTime } from "@/lib/app/format"

/**
 * A time on a page the server renders: the server writes it in its own time zone and the browser in the viewer's,
 * so the browser's text wins without a hydration error.
 */
export function When({ at, only }: { at: string; only?: "clock" }) {
  return (
    <time dateTime={at} suppressHydrationWarning>
      {only === "clock" ? clock(at) : dateTime(at)}
    </time>
  )
}
