import type { Me } from "@uchi/api"
import { APP_ORIGIN, hostRole } from "@uchi/config"
import { t } from "@uchi/i18n"
import type { Metadata } from "next"
import { headers } from "next/headers"
import type { ReactNode } from "react"
import { Providers } from "@/components/app/providers"
import { Shell } from "@/components/app/shell"
import { meOf } from "@/lib/server/me"
import { viewer } from "@/lib/server/session"

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_ORIGIN ?? APP_ORIGIN),
  title: { default: t("app.title"), template: `%s · ${t("app.title")}` },
  // added to a Home Screen it opens on its own, which is also what lets an iPhone show its notifications
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: t("app.title"), statusBarStyle: "default" },
}

/** The app (app.uchipay.xyz): one shell around every page, the account read on the server first. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const host = hostRole((await headers()).get("host"))
  const me: Me = await viewer()
    .then((v) => meOf(v))
    .catch(() => ({ signedIn: false }) as const)
  return (
    <Providers base={host === "app" ? "" : "/app"} me={me}>
      <Shell>{children}</Shell>
    </Providers>
  )
}
