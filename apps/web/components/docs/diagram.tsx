import { ImageZoom } from "fumadocs-ui/components/image-zoom"

/**
 * An architecture diagram (.github/diagrams, Mermaid in Uchi's paper colours), opening full size on a click. The docs
 * are light only, so only the paper picture is shown. Re-render with the commands in .github/diagrams/README.md.
 */
const SIZE = {
  system: [1568, 1226],
  "bill-flow": [1568, 1018],
  "card-flow": [1568, 758],
} as const

export type DiagramName = keyof typeof SIZE

export function Diagram({
  name,
  alt,
  caption,
}: {
  name: DiagramName
  alt: string
  caption?: string
}) {
  const [width, height] = SIZE[name]
  return (
    <figure className="not-prose my-8">
      <div className="overflow-hidden rounded-xl border border-rule bg-paper">
        <ImageZoom
          src={`/diagrams/${name}.png`}
          alt={alt}
          width={width}
          height={height}
          className="block h-auto w-full"
        />
      </div>
      {caption ? <figcaption className="mt-2.5 text-[13px] text-mute">{caption}</figcaption> : null}
    </figure>
  )
}
