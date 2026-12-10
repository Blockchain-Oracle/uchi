import type { Me } from "@uchi/api"
import { APP_ORIGIN, hostRole } from "@uchi/config"
import { lang, t } from "@uchi/i18n"
import { payingPaused, rememberLang } from "@uchi/services"
import type { Metadata } from "next"
import { headers } from "next/headers"
import type { ReactNode } from "react"
import { Providers } from "@/components/app/providers"
import { Shell } from "@/components/app/shell"
import { db } from "@/lib/server/db"
import { meOf } from "@/lib/server/me"
import { viewer } from "@/lib/server/session"

export function generateMetadata(): Metadata {
  return {
    metadataBase: new URL(process.env.APP_ORIGIN ?? APP_ORIGIN),
    title: { default: t("app.title"), template: `%s · ${t("app.title")}` },
    // added to a Home Screen it opens on its own, which is also what lets an iPhone show its notifications
    manifest: "/manifest.webmanifest",
    appleWebApp: { capable: true, title: t("app.title"), statusBarStyle: "default" },
  }
}

const NOT_PAUSED = { paused: false, reason: null }

/** The app (app.uchipay.xyz): one shell around every page, the account read on the server first. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const host = hostRole((await headers()).get("host"))
  const [me, paused]: [Me, { paused: boolean; reason: string | null }] = await Promise.all([
    viewer()
      .then((v) => {
        // the language chosen here goes with the account, for its emails and pushes (never waited on)
        if (v) void rememberLang(db(), v.accountId, lang()).catch(() => undefined)
        return meOf(v)
      })
      .catch(() => ({ signedIn: false }) as const),
    // never hold a page for Aevum: past 1.5 s the page draws, and the banner reads it again by itself
    Promise.race([
      payingPaused(db()),
      new Promise<null>((r) => setTimeout(() => r(null), 1_500)),
    ]).then(
      (s) => s ?? NOT_PAUSED,
      () => NOT_PAUSED,
    ),
  ])
  return (
    <Providers base={host === "app" ? "" : "/app"} me={me}>
      <Shell paused={{ paused: paused.paused, reason: paused.reason }}>{children}</Shell>
    </Providers>
  )
}
