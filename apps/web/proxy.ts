import { APP_ORIGIN, HOSTS, hostRole } from "@uchi/config"
import { type NextRequest, NextResponse } from "next/server"

/**
 * The app answers on app.uchipay.xyz at `/`: its pages live under `app/app/`, so the app host's paths are
 * rewritten there (on localhost the same pages open as `/app/…`). API routes, assets and the public receipt are
 * shared by every host. A pay link, a tap sticker or a shared card typed on the apex (uchipay.xyz/p/…) opens on the
 * app, where its page lives.
 */
export function proxy(request: NextRequest) {
  const host = request.headers.get("host")
  const role = hostRole(host)
  const apex = (host ?? "").toLowerCase().split(":")[0] === HOSTS.site
  if (apex && /^\/(p|t|c)\/[^/]+$/.test(request.nextUrl.pathname)) {
    return NextResponse.redirect(`${APP_ORIGIN}${request.nextUrl.pathname}`, 308)
  }
  if (role !== "app") return NextResponse.next()
  const url = request.nextUrl.clone()
  if (url.pathname === "/app" || url.pathname.startsWith("/app/")) return NextResponse.next()
  url.pathname = url.pathname === "/" ? "/app" : `/app${url.pathname}`
  return NextResponse.rewrite(url)
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|logos|\\.well-known|icon.svg|favicon.ico|r/).*)"],
}
