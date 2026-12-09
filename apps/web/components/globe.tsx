import { geoGraticule10, geoOrthographic, geoPath } from "d3-geo"
import { feature } from "topojson-client"
import type { GeometryCollection, Topology } from "topojson-specification"
import world from "world-atlas/countries-110m.json"

type World = Topology<{ countries: GeometryCollection<{ name: string }>; land: GeometryCollection }>
const topology = world as unknown as World

/** The globe is drawn once per server start: Natural Earth's 1:110m map, turned so Nigeria faces you. */
const SIZE = 1000
const C = SIZE / 2
const R = C - 6
const NIGERIA_ID = "566"
const LAGOS: [number, number] = [3.38, 6.52]
const LONDON: [number, number] = [-0.13, 51.51]

const projection = geoOrthographic().scale(R).translate([C, C]).rotate([-8, 14]).precision(0.2)
const path = geoPath(projection).digits(1)

const nigeria = topology.objects.countries.geometries.find((g) => g.id === NIGERIA_ID)
if (!nigeria) throw new Error("world-atlas has no Nigeria")

const SPHERE = path({ type: "Sphere" }) ?? ""
const GRATICULE = path(geoGraticule10()) ?? ""
const LAND = path(feature(topology, topology.objects.land)) ?? ""
const NIGERIA = path(feature(topology, nigeria)) ?? ""

const at = (point: [number, number]): [number, number] => projection(point) ?? [C, C]
const [lagosX, lagosY] = at(LAGOS)
const [londonX, londonY] = at(LONDON)

/**
 * London to Lagos as a flight arc: the two cities sit almost on one meridian, so the great circle
 * alone draws a straight line. The arc bows west over the Atlantic by a third of its length.
 */
const BOW = 0.34
const chordX = lagosX - londonX
const chordY = lagosY - londonY
const ROUTE = `M${londonX.toFixed(1)} ${londonY.toFixed(1)}Q${(
  (londonX + lagosX) / 2 - chordY * BOW
).toFixed(
  1,
)} ${((londonY + lagosY) / 2 + chordX * BOW).toFixed(1)} ${lagosX.toFixed(1)} ${lagosY.toFixed(1)}`

/** Two rings around the globe: the back half is drawn behind it, the front half over it. */
const RINGS = [
  { rx: 700, ry: 180, angle: -12 },
  { rx: 610, ry: 300, angle: 22 },
] as const

export function Globe({ className }: { className?: string }) {
  return (
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} overflow="visible" className={className} aria-hidden>
      <defs>
        <radialGradient id="globe-ocean" cx="36%" cy="28%" r="78%">
          <stop offset="0" stopColor="#a9b3ff" />
          <stop offset="0.45" stopColor="#5d69f7" />
          <stop offset="1" stopColor="#2a31c4" />
        </radialGradient>
        <linearGradient id="globe-land" x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#d8defe" />
        </linearGradient>
        <radialGradient id="globe-shade" cx="50%" cy="50%" r="50%">
          <stop offset="0.62" stopColor="#141a78" stopOpacity="0" />
          <stop offset="1" stopColor="#141a78" stopOpacity="0.42" />
        </radialGradient>
        <radialGradient id="globe-shine" cx="34%" cy="22%" r="42%">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.5" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="globe-halo" cx="50%" cy="50%" r="50%">
          <stop offset="0.9" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="0.95" stopColor="#ffffff" stopOpacity="0.32" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
      </defs>

      {RINGS.map((ring) => (
        <ellipse
          key={`back-${ring.angle}`}
          cx={C}
          cy={C}
          rx={ring.rx}
          ry={ring.ry}
          transform={`rotate(${ring.angle} ${C} ${C})`}
          className="fill-none stroke-white/30"
          strokeWidth={2}
        />
      ))}

      <circle cx={C} cy={C} r={R + 40} fill="url(#globe-halo)" />
      <path d={SPHERE} fill="url(#globe-ocean)" />
      <path d={GRATICULE} className="fill-none stroke-white/15" strokeWidth={1} />
      <path d={LAND} fill="url(#globe-land)" />
      <path d={NIGERIA} className="fill-lime stroke-white" strokeWidth={2} />
      <path d={SPHERE} fill="url(#globe-shade)" />
      <path d={SPHERE} fill="url(#globe-shine)" />
      <path d={SPHERE} className="fill-none stroke-white/60" strokeWidth={3} />

      <path
        d={ROUTE}
        className="globe-route fill-none stroke-ink"
        strokeWidth={4}
        strokeLinecap="round"
        strokeDasharray="2 12"
      />
      <circle cx={londonX} cy={londonY} r={9} className="fill-white stroke-ink" strokeWidth={4} />
      <circle cx={lagosX} cy={lagosY} r={22} className="globe-pulse fill-white/70" />
      <circle cx={lagosX} cy={lagosY} r={10} className="fill-ink stroke-white" strokeWidth={4} />

      {RINGS.map((ring) => (
        <path
          key={`front-${ring.angle}`}
          d={`M${C - ring.rx} ${C}A${ring.rx} ${ring.ry} 0 0 0 ${C + ring.rx} ${C}`}
          transform={`rotate(${ring.angle} ${C} ${C})`}
          className="fill-none stroke-white/70"
          strokeWidth={2}
        />
      ))}
    </svg>
  )
}
