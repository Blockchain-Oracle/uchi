import Image from "next/image"

/** A biller's real logo as a floating coin with a silver rim. Decoration only: hidden from readers. */
export function Coin({
  src,
  tilt,
  delay,
  className,
}: {
  src: string
  tilt: number
  delay: number
  className: string
}) {
  return (
    <div
      aria-hidden
      className={`coin absolute ${className}`}
      style={{ animationDelay: `${delay}ms` }}
    >
      <div className="coin-face" style={{ rotate: `${tilt}deg` }}>
        <Image
          src={src}
          alt=""
          width={128}
          height={128}
          loading="eager"
          className="size-full rounded-full object-cover"
        />
      </div>
    </div>
  )
}

/** Logos small and round, overlapping, with a white ring between them. */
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
        <Image
          key={src}
          src={src}
          alt=""
          width={128}
          height={128}
          loading={eager ? "eager" : "lazy"}
          className={`${size} ${i > 0 ? overlap : ""} rounded-full bg-white object-cover ring-[3px] ring-white`}
        />
      ))}
      {more ? (
        <span
          className={`${size} ${overlap} grid place-items-center rounded-full bg-white text-[14px] font-semibold text-ink ring-[3px] ring-white`}
        >
          {more}
        </span>
      ) : null}
    </span>
  )
}
