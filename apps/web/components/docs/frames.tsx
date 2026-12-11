/* Pre-sized WebP captures served from public/shots: next/image would only re-encode them. */
import type { ReactNode } from "react"

/**
 * Real captures of Uchi in frames (DESIGN.md § Docs): a phone (ink bezel, 390:844 screen), a row of phones that
 * scrolls sideways on small screens, and a browser window for the 1920 × 1080 desktop captures.
 */
export function Phone({
  src,
  alt,
  caption,
  eager = false,
}: {
  src: string
  alt: string
  caption?: ReactNode
  eager?: boolean
}) {
  return (
    <figure className="not-prose m-0 flex flex-col items-center gap-3">
      <div className="w-full max-w-[16.5rem] rounded-[2.6rem] bg-ink p-[3.4%] shadow-lift">
        <div className="overflow-hidden rounded-[2.2rem] bg-paper">
          {/* biome-ignore lint/performance/noImgElement: a pre-sized WebP capture */}
          <img
            src={`/shots/phone/${src}.webp`}
            alt={alt}
            width={780}
            height={1688}
            loading={eager ? "eager" : "lazy"}
            decoding="async"
            className="block aspect-[390/844] w-full object-cover object-top"
          />
        </div>
      </div>
      {caption ? (
        <figcaption className="max-w-[16.5rem] text-center text-[13px] leading-snug text-mute">
          {caption}
        </figcaption>
      ) : null}
    </figure>
  )
}

/** Phones side by side; on a phone they scroll sideways instead of shrinking. */
export function Phones({ children }: { children: ReactNode }) {
  return (
    <div className="not-prose -mx-4 my-8 overflow-x-auto px-4 [scrollbar-width:none]">
      <div className="grid min-w-[34rem] auto-cols-fr grid-flow-col gap-5 sm:min-w-0">
        {children}
      </div>
    </div>
  )
}

/** A desktop capture (1920 × 1080) in a browser window with its address; it opens full size on a click. */
export function Shot({
  src,
  alt,
  caption,
  url = "app.uchipay.xyz",
  eager = false,
  tall = false,
  h,
}: {
  src: string
  alt: string
  caption?: ReactNode
  url?: string
  eager?: boolean
  /** A 4:3 capture (the 1200 px stage captures) instead of 16:9. */
  tall?: boolean
  /** The capture's height at 1600 px wide, for the stage captures that run longer than 4:3. */
  h?: number
}) {
  return (
    <figure className="not-prose my-8">
      <div className="overflow-hidden rounded-xl border border-rule bg-card shadow-lift">
        <div className="flex h-8 items-center gap-1.5 border-b border-rule bg-wash px-3.5">
          <span className="size-2.5 rounded-full bg-ink/15" />
          <span className="size-2.5 rounded-full bg-ink/15" />
          <span className="size-2.5 rounded-full bg-ink/15" />
          <span className="ms-3 truncate font-mono text-[11px] text-mute">{url}</span>
        </div>
        <a href={`/shots/wide/${src}.webp`} target="_blank" rel="noreferrer" aria-label={alt}>
          {/* biome-ignore lint/performance/noImgElement: a pre-sized WebP capture */}
          <img
            src={`/shots/wide/${src}.webp`}
            alt={alt}
            width={1600}
            height={h ?? (tall ? 1200 : 900)}
            loading={eager ? "eager" : "lazy"}
            decoding="async"
            className="block h-auto w-full"
          />
        </a>
      </div>
      {caption ? (
        <figcaption className="mt-3 text-center text-[13px] text-mute">{caption}</figcaption>
      ) : null}
    </figure>
  )
}

/** A cropped capture (a chat card, a printed page) on a soft panel. */
export function Crop({
  src,
  alt,
  caption,
  width,
  height,
}: {
  src: string
  alt: string
  caption?: ReactNode
  width: number
  height: number
}) {
  return (
    <figure className="not-prose my-8">
      <div className="flex justify-center rounded-xl bg-wash p-5 sm:p-8">
        {/* biome-ignore lint/performance/noImgElement: a pre-sized WebP capture */}
        <img
          src={`/shots/${src}.webp`}
          alt={alt}
          width={width}
          height={height}
          loading="lazy"
          decoding="async"
          className="block h-auto w-full max-w-[34rem] rounded-lg"
        />
      </div>
      {caption ? (
        <figcaption className="mt-3 text-center text-[13px] text-mute">{caption}</figcaption>
      ) : null}
    </figure>
  )
}
