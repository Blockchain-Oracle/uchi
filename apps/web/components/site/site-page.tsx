import { APP_ORIGIN } from "@uchi/config"
import { headers } from "next/headers"
import type { ReactNode } from "react"
import { Nav, type Role, SiteFooter } from "@/components/site/chrome"

const HERE: Role = "site"

/** Where the app is from this request: its own host in production, `/app` on a local or preview origin. */
export async function appBase(): Promise<string> {
  const host = (await headers()).get("host") ?? ""
  return host.split(":")[0]?.endsWith("uchipay.xyz") ? APP_ORIGIN : "/app"
}

/**
 * A plain site page (DESIGN.md § S07 pages): the compact ink frame with the notch nav, the title and one line, then
 * the page on paper and the site's foot. No motion of its own.
 */
export async function SitePage({
  title,
  lead,
  width = "max-w-[1040px]",
  children,
}: {
  title: string
  lead?: ReactNode
  width?: string
  children: ReactNode
}) {
  const app = await appBase()
  return (
    <>
      <div className="relative p-2.5">
        <div className="relative overflow-hidden rounded-frame bg-ink pb-10 text-on-ink md:pb-14">
          <span aria-hidden className="dot-grid absolute inset-0" />
          <Nav role={HERE} app={app} current={false} />
          <div className={`relative z-10 mx-auto px-5 pt-8 sm:px-8 sm:pt-12 ${width}`}>
            <h1 className="font-display text-display-lg text-balance">{title}</h1>
            {lead ? (
              <p className="mt-3 max-w-[640px] text-[17px] leading-7 text-pretty text-on-ink/65">
                {lead}
              </p>
            ) : null}
          </div>
        </div>
      </div>
      <main className={`mx-auto px-5 pt-6 pb-14 sm:px-8 md:pb-20 ${width}`}>{children}</main>
      <SiteFooter />
    </>
  )
}
