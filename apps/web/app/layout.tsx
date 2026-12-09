import { t } from "@uchi/i18n"
import type { Metadata, Viewport } from "next"
import { Geist_Mono, Inter, Inter_Tight } from "next/font/google"
import type { ReactNode } from "react"
import "./globals.css"

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" })
const interTight = Inter_Tight({
  subsets: ["latin"],
  variable: "--font-inter-tight",
  display: "swap",
})
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" })

export const metadata: Metadata = {
  title: t("brand.name"),
  description: t("holding.site.body"),
}

export const viewport: Viewport = {
  themeColor: "#d5edff",
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${interTight.variable} ${geistMono.variable}`}>
      <body className="font-sans">{children}</body>
    </html>
  )
}
