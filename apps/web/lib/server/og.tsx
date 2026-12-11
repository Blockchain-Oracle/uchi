import "server-only"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { BillerId } from "@uchi/config"
import { ImageResponse } from "next/og"
import { BILLER_LOGO, plainField } from "@/lib/biller-logos"

/**
 * Share images (DESIGN.md § Family pays): paper, the wordmark with its orange dot, the state as a chip, a white card
 * with the amount and the biller's logo, and the promise at the foot. Never a name or a number: the image travels
 * further than the link.
 */
export const OG_SIZE = { width: 1200, height: 630 }

const INK = "#161617"
const PAPER = "#f2efe9"
const MUTE = "#8a8784"
const RULE = "#e4dfd6"
const LIVE = "#ff5a1f"

export type Tone = "ink" | "wash" | "delivered" | "refund"
const CHIP: Record<Tone, { background: string; color: string }> = {
  ink: { background: INK, color: PAPER },
  wash: { background: "#e9e4da", color: INK },
  delivered: { background: "#dbe9d4", color: "#1e7a4e" },
  refund: { background: "#dce5f2", color: "#2f5da8" },
}

const fonts = new Map<string, Promise<ArrayBuffer | null>>()

/** One weight of a Google font as TrueType, subset to the characters drawn (Satori needs the file itself). */
function font(family: string, weight: number, text: string): Promise<ArrayBuffer | null> {
  const key = `${family}|${weight}|${text}`
  let f = fonts.get(key)
  if (!f) {
    f = (async () => {
      try {
        const q = `family=${family.replace(/ /g, "+")}:wght@${weight}&text=${encodeURIComponent(text)}`
        const css = await (await fetch(`https://fonts.googleapis.com/css2?${q}`)).text()
        const url = /src: url\((.+?)\) format\('(?:opentype|truetype)'\)/.exec(css)?.[1]
        return url ? await (await fetch(url)).arrayBuffer() : null
      } catch {
        return null
      }
    })()
    fonts.set(key, f)
  }
  return f
}

/** The biller's logo as a data URL, read from `public/`. */
async function logo(serviceId: string): Promise<string | null> {
  const path = BILLER_LOGO[serviceId as BillerId]
  if (!path) return null
  try {
    const bytes = await readFile(join(process.cwd(), "public", path))
    return `data:image/png;base64,${bytes.toString("base64")}`
  } catch {
    return null
  }
}

export async function shareImage(s: {
  chip: { label: string; tone: Tone } | null
  amount: string
  line: string
  serviceId: string | null
  foot: string
}): Promise<ImageResponse> {
  // as Home's discs: a logo on a plain field sits inside that colour; any other covers the circle, clipped round
  const logoPath = s.serviceId ? BILLER_LOGO[s.serviceId as BillerId] : undefined
  const markField = logoPath ? plainField(logoPath) : undefined
  const [display, body, naira, mark] = await Promise.all([
    font("Funnel Display", 600, `uchı${s.amount}`),
    font("Funnel Sans", 500, `${s.chip?.label ?? ""}${s.line}${s.foot}`),
    // Funnel has no naira sign: Inter Tight lends that one glyph
    font("Inter Tight", 600, "₦"),
    s.serviceId ? logo(s.serviceId) : Promise.resolve(null),
  ])
  const loaded = [
    display
      ? { name: "Display", data: display, weight: 600 as const, style: "normal" as const }
      : null,
    body ? { name: "Body", data: body, weight: 500 as const, style: "normal" as const } : null,
    naira ? { name: "Naira", data: naira, weight: 600 as const, style: "normal" as const } : null,
  ].filter((f) => f !== null)

  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        background: PAPER,
        color: INK,
        padding: 64,
        fontFamily: body ? "Body" : "sans-serif",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div
          style={{
            display: "flex",
            alignItems: "flex-end",
            fontFamily: display ? "Display" : undefined,
            fontSize: 52,
            letterSpacing: -2.3,
            lineHeight: 1,
          }}
        >
          uch
          <div style={{ display: "flex", position: "relative" }}>
            ı
            <div
              style={{
                position: "absolute",
                top: 2,
                left: 3,
                width: 14,
                height: 14,
                borderRadius: 999,
                background: LIVE,
              }}
            />
          </div>
        </div>
        {s.chip ? (
          <div
            style={{
              display: "flex",
              fontSize: 32,
              padding: "12px 30px",
              borderRadius: 999,
              ...CHIP[s.chip.tone],
            }}
          >
            {s.chip.label}
          </div>
        ) : null}
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 40,
          background: "#ffffff",
          borderRadius: 48,
          padding: "48px 56px",
          border: `2px solid ${RULE}`,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
          <div
            style={{
              display: "flex",
              fontFamily: display ? "Display, Naira" : undefined,
              fontSize: 136,
              letterSpacing: -6.8,
              lineHeight: 1,
            }}
          >
            {s.amount}
          </div>
          <div style={{ display: "flex", fontSize: 38, color: MUTE, marginTop: 18 }}>{s.line}</div>
        </div>
        {mark ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 140,
              height: 140,
              flexShrink: 0,
              borderRadius: 999,
              border: `2px solid ${RULE}`,
              background: markField ?? "#ffffff",
              overflow: "hidden",
            }}
          >
            {markField ? (
              <img src={mark} width={100} height={100} alt="" style={{ objectFit: "contain" }} />
            ) : (
              <img
                src={mark}
                width={136}
                height={136}
                alt=""
                style={{ objectFit: "cover", borderRadius: 999 }}
              />
            )}
          </div>
        ) : null}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 28, color: MUTE }}>
        <div style={{ width: 12, height: 12, borderRadius: 999, background: LIVE }} />
        {s.foot}
      </div>
    </div>,
    { ...OG_SIZE, fonts: loaded },
  )
}

/**
 * A docs page's link preview: paper, the wordmark with "Docs", the section as an ink chip, the page's title in Funnel
 * Display and its one-line pitch, the docs' address at the foot.
 */
export async function docsImage(s: {
  label: string
  section: string
  title: string
  description: string
  foot: string
}): Promise<ImageResponse> {
  const label = s.label.toUpperCase()
  const [display, body] = await Promise.all([
    font("Funnel Display", 600, `uchı${s.title}`),
    font("Funnel Sans", 500, `${label}${s.section}${s.description}${s.foot}`),
  ])
  const loaded = [
    display
      ? { name: "Display", data: display, weight: 600 as const, style: "normal" as const }
      : null,
    body ? { name: "Body", data: body, weight: 500 as const, style: "normal" as const } : null,
  ].filter((f) => f !== null)
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        background: PAPER,
        color: INK,
        padding: 64,
        fontFamily: body ? "Body" : "sans-serif",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 18 }}>
          <div
            style={{
              display: "flex",
              alignItems: "flex-end",
              fontFamily: display ? "Display" : undefined,
              fontSize: 52,
              letterSpacing: -2.3,
              lineHeight: 1,
            }}
          >
            uch
            <div style={{ display: "flex", position: "relative" }}>
              ı
              <div
                style={{
                  position: "absolute",
                  top: 2,
                  left: 3,
                  width: 14,
                  height: 14,
                  borderRadius: 999,
                  background: LIVE,
                }}
              />
            </div>
          </div>
          <div
            style={{
              display: "flex",
              fontSize: 22,
              letterSpacing: 2.5,
              color: MUTE,
              paddingBottom: 6,
            }}
          >
            {label}
          </div>
        </div>
        <div
          style={{
            display: "flex",
            fontSize: 28,
            padding: "10px 26px",
            borderRadius: 999,
            ...CHIP.ink,
          }}
        >
          {s.section}
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
        <div
          style={{
            display: "flex",
            fontFamily: display ? "Display" : undefined,
            fontSize: s.title.length > 28 ? 76 : 96,
            letterSpacing: -3.5,
            lineHeight: 1.02,
          }}
        >
          {s.title}
        </div>
        <div
          style={{
            display: "flex",
            fontSize: 34,
            lineHeight: 1.3,
            color: "#454340",
            maxWidth: 1000,
          }}
        >
          {s.description}
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 28, color: MUTE }}>
        <div style={{ width: 12, height: 12, borderRadius: 999, background: LIVE }} />
        {s.foot}
      </div>
    </div>,
    { ...OG_SIZE, fonts: loaded },
  )
}
