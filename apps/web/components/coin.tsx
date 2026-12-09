import Image from "next/image"
import { plainField } from "@/lib/biller-logos"

/**
 * A biller's logo in a circle. Wordmarks drawn on a plain field sit whole inside the circle on that
 * field (a square inscribed in a circle is about 71% of its width); full-colour tiles fill it.
 */
export function LogoDisc({
  src,
  className = "",
  eager = false,
}: {
  src: string
  className?: string
  eager?: boolean
}) {
  const field = plainField(src)
  return (
    <span
      className={`grid shrink-0 place-items-center overflow-hidden rounded-full bg-white ${className}`}
      style={field ? { backgroundColor: field } : undefined}
    >
      <Image
        src={src}
        alt=""
        width={128}
        height={128}
        loading={eager ? "eager" : "lazy"}
        className={field ? "size-[74%] object-contain" : "size-full object-cover"}
      />
    </span>
  )
}

/** Logos small and round in a row: overlapping like coins (the headline glyph) or spaced so every wordmark reads whole (the cards). */
export function LogoStack({
  logos,
  more,
  size = "size-12",
  overlap = "-ml-3",
  eager = false,
}: {
  logos: readonly string[]
  more?: string
  size?: string
  overlap?: string
  /** For stacks in the first screen; the rest load as they scroll in. */
  eager?: boolean
}) {
  return (
    <span className="flex items-center">
      {logos.map((src, i) => (
        <LogoDisc
          key={src}
          src={src}
          eager={eager}
          className={`${size} ${i > 0 ? overlap : ""} ring-[3px] ring-white`}
        />
      ))}
      {more ? (
        <span
          className={`${size} ${overlap} grid place-items-center rounded-full bg-white text-[14px] font-semibold text-ink tabular-nums ring-[3px] ring-white`}
        >
          {more}
        </span>
      ) : null}
    </span>
  )
}
