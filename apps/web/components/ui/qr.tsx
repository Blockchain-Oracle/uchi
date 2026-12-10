import { create } from "qrcode"
import type { ComponentProps } from "react"

/**
 * A QR code as an SVG: ink dots on white, with the three corner squares drawn solid and rounded so every camera
 * locks on (DESIGN.md § Family pays).
 */
export function QR({
  value,
  size = 176,
  label,
  ...rest
}: Omit<ComponentProps<"svg">, "children"> & { value: string; size?: number; label: string }) {
  const code = create(value, { errorCorrectionLevel: "M" })
  const n = code.modules.size
  const at = (r: number, c: number) => code.modules.get(r, c) === 1
  const finder = (r: number, c: number) =>
    (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7)
  const dots: string[] = []
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!at(r, c) || finder(r, c)) continue
      dots.push(`M${c + 0.5} ${r + 0.08}a0.42 0.42 0 1 1 0 0.84a0.42 0.42 0 1 1 0-0.84z`)
    }
  }
  const corners = [
    [0, 0],
    [0, n - 7],
    [n - 7, 0],
  ] as const
  return (
    <svg
      viewBox={`-1 -1 ${n + 2} ${n + 2}`}
      width={size}
      height={size}
      role="img"
      aria-label={label}
      shapeRendering="geometricPrecision"
      {...rest}
    >
      <rect x={-1} y={-1} width={n + 2} height={n + 2} fill="#ffffff" />
      <path d={dots.join("")} fill="#161617" />
      {corners.map(([r, c]) => (
        <g key={`${r}-${c}`} fill="#161617">
          <path fillRule="evenodd" d={`${rounded(c, r, 7, 2)}${rounded(c + 1, r + 1, 5, 1.4)}`} />
          <path d={rounded(c + 2, r + 2, 3, 0.9)} />
        </g>
      ))}
    </svg>
  )
}

/** A rounded square as path data (even-odd cuts the ring). */
function rounded(x: number, y: number, s: number, radius: number) {
  const r = Math.min(radius, s / 2)
  return `M${x + r} ${y}h${s - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${s - 2 * r}a${r} ${r} 0 0 1 -${r} ${r}h-${s - 2 * r}a${r} ${r} 0 0 1 -${r} -${r}v-${s - 2 * r}a${r} ${r} 0 0 1 ${r} -${r}z`
}
