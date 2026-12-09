/** A 5×5 mirrored pattern drawn from an address: the same account always looks the same. */
export function Identicon({
  address,
  className = "size-9",
}: {
  address: string
  className?: string
}) {
  const hex = address.toLowerCase().replace(/^0x/, "")
  const hue = Number.parseInt(hex.slice(0, 4) || "0", 16) % 360
  const cells: { x: number; y: number }[] = []
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 3; x++) {
      const nibble = Number.parseInt(hex[(y * 3 + x + 4) % hex.length] ?? "0", 16)
      if (nibble % 2 === 0) {
        cells.push({ x, y })
        if (x < 2) cells.push({ x: 4 - x, y })
      }
    }
  }
  return (
    <svg viewBox="0 0 7 7" className={`rounded-full ${className}`} aria-hidden>
      <rect width="7" height="7" fill={`hsl(${hue} 80% 92%)`} />
      {cells.map((c) => (
        <rect
          key={`${c.x}-${c.y}`}
          x={c.x + 1}
          y={c.y + 1}
          width="1"
          height="1"
          fill={`hsl(${hue} 70% 42%)`}
        />
      ))}
    </svg>
  )
}
