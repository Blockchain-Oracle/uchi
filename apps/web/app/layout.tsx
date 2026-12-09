import { t } from "@uchi/i18n"
import type { Metadata, Viewport } from "next"
import { Doto, Geist, Geist_Mono } from "next/font/google"
import type { ReactNode } from "react"
import "./globals.css"

const geist = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" })
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" })
const doto = Doto({ subsets: ["latin"], weight: "700", variable: "--font-doto", display: "swap" })

export const metadata: Metadata = {
  title: t("brand.name"),
  description: t("holding.site.body"),
}

export const viewport: Viewport = {
  themeColor: "#f3f2ee",
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} ${geistMono.variable} ${doto.variable}`}>
      <body className="font-sans">{children}</body>
    </html>
  )
}
