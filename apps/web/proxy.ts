import { hostRole } from "@uchi/config"
import { type NextRequest, NextResponse } from "next/server"

/**
 * The app answers on app.uchipay.xyz at `/`: its pages live under `app/app/`, so the app host's paths are
 * rewritten there (on localhost the same pages open as `/app/…`). API routes, assets and the public receipt are
 * shared by every host.
 */
export function proxy(request: NextRequest) {
  if (hostRole(request.headers.get("host")) !== "app") return NextResponse.next()
  const url = request.nextUrl.clone()
  if (url.pathname === "/app" || url.pathname.startsWith("/app/")) return NextResponse.next()
  url.pathname = url.pathname === "/" ? "/app" : `/app${url.pathname}`
  return NextResponse.rewrite(url)
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|logos|\\.well-known|icon.svg|favicon.ico|r/).*)"],
}
