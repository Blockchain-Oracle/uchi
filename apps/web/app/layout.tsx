import { SITE_ORIGIN } from "@uchi/config"
import { isLang, LANG_COOKIE, t } from "@uchi/i18n"
import type { Metadata, Viewport } from "next"
import { Funnel_Display, Funnel_Sans, Geist_Mono } from "next/font/google"
import { cookies } from "next/headers"
import type { ReactNode } from "react"
import { ReloadOnNewBuild } from "@/components/reload-on-new-build"
import "./globals.css"

/**
 * Type (DESIGN.md § Typography): Funnel Sans for everything you read and tap, Funnel Display for headings and money,
 * Geist Mono for labels, ids, times, tokens and card digits.
 */
const funnelSans = Funnel_Sans({
  subsets: ["latin"],
  variable: "--font-funnel-sans",
  display: "swap",
})
const funnelDisplay = Funnel_Display({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-funnel-display",
  display: "swap",
})
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" })

export function generateMetadata(): Metadata {
  return {
    // share images need absolute addresses: the site's own origin (localhost in development)
    metadataBase: new URL(process.env.SITE_ORIGIN ?? SITE_ORIGIN),
    title: t("brand.name"),
    description: t("holding.site.body"),
  }
}

/** Light only: the browser's bars take the paper colour. */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  colorScheme: "light",
  themeColor: "#f2efe9",
}

/** Every page reads in the visitor's language (the `uchi_lang` cookie; instrumentation.ts gives t() the same one). */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const chosen = (await cookies()).get(LANG_COOKIE)?.value
  return (
    <html
      lang={isLang(chosen) ? chosen : "en"}
      className={`${funnelSans.variable} ${funnelDisplay.variable} ${geistMono.variable} antialiased`}
    >
      <body className="font-sans">
        <ReloadOnNewBuild />
        {children}
      </body>
    </html>
  )
}
