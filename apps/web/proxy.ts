import { APP_ORIGIN, HOSTS, hostRole } from "@uchi/config"
import { type NextRequest, NextResponse } from "next/server"

/**
 * The app answers on app.uchipay.xyz at `/`: its pages live under `app/app/`, so the app host's paths are
 * rewritten there (on localhost the same pages open as `/app/…`). API routes, assets and the public receipt are
 * shared by every host. A pay link, a tap sticker, a shared card or an invoice typed on the apex (uchipay.xyz/p/…) opens on the
 * app, where its page lives. The MCP host answers AI apps at `/mcp` and shows people the guide at `/` (S05); the
 * OAuth sign-in (`/oauth/authorize`) is the same on every host.
 */
export function proxy(request: NextRequest) {
  const host = request.headers.get("host")
  const role = hostRole(host)
  const apex = (host ?? "").toLowerCase().split(":")[0] === HOSTS.site
  if (apex && /^\/(p|t|c|i)\/[^/]+$/.test(request.nextUrl.pathname)) {
    return NextResponse.redirect(`${APP_ORIGIN}${request.nextUrl.pathname}`, 308)
  }
  if (role === "mcp") {
    const url = request.nextUrl.clone()
    if (url.pathname === "/mcp" || url.pathname === "/mcp/") url.pathname = "/api/mcp"
    else if (url.pathname === "/") url.pathname = "/ai"
    else return NextResponse.next()
    return NextResponse.rewrite(url)
  }
  if (role !== "app") return NextResponse.next()
  const url = request.nextUrl.clone()
  if (url.pathname === "/app" || url.pathname.startsWith("/app/")) return NextResponse.next()
  url.pathname = url.pathname === "/" ? "/app" : `/app${url.pathname}`
  return NextResponse.rewrite(url)
}

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|logos|\\.well-known|oauth/|icon.svg|favicon.ico|llms.txt|sw.js|offline.html|manifest.webmanifest|r/|print/).*)",
  ],
}
