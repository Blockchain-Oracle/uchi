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

/** The globe in paper lines on ink: land as a faint fill, Nigeria and the London–Lagos route in the live orange. */
export function Globe({ className }: { className?: string }) {
  return (
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} overflow="visible" className={className} aria-hidden>
      <defs>
        <radialGradient id="globe-shade" cx="38%" cy="30%" r="75%">
          <stop offset="0" stopColor="#f2efe9" stopOpacity="0.09" />
          <stop offset="1" stopColor="#f2efe9" stopOpacity="0" />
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
          className="fill-none stroke-on-ink/10"
          strokeWidth={2}
        />
      ))}

      <path d={SPHERE} fill="url(#globe-shade)" />
      <path d={GRATICULE} className="fill-none stroke-on-ink/10" strokeWidth={1.2} />
      <path d={LAND} className="fill-on-ink/10 stroke-on-ink/35" strokeWidth={1.6} />
      <path d={NIGERIA} className="fill-live stroke-live" strokeWidth={2} />
      <path d={SPHERE} className="fill-none stroke-on-ink/30" strokeWidth={2.5} />

      <path
        d={ROUTE}
        className="globe-route fill-none stroke-live"
        strokeWidth={4}
        strokeLinecap="round"
        strokeDasharray="2 12"
      />
      <circle cx={londonX} cy={londonY} r={9} className="fill-ink stroke-on-ink" strokeWidth={4} />
      <circle cx={lagosX} cy={lagosY} r={26} className="globe-pulse fill-live/35" />
      <circle cx={lagosX} cy={lagosY} r={10} className="fill-live stroke-on-ink" strokeWidth={4} />

      {RINGS.map((ring) => (
        <path
          key={`front-${ring.angle}`}
          d={`M${C - ring.rx} ${C}A${ring.rx} ${ring.ry} 0 0 0 ${C + ring.rx} ${C}`}
          transform={`rotate(${ring.angle} ${C} ${C})`}
          className="fill-none stroke-on-ink/25"
          strokeWidth={2}
        />
      ))}
    </svg>
  )
}
