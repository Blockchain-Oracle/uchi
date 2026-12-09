/**
 * Motion tokens (design/DESIGN.md § Motion). Durations in ms and springs as
 * `{ stiffness, damping, mass }`, so the phone app uses the same numbers.
 */
export const EASE = {
  reveal: [0.22, 1, 0.36, 1],
  cover: [0.76, 0, 0.24, 1],
  pop: [0.34, 1.45, 0.5, 1],
  count: [0.65, 0, 0.35, 1],
} as const

export const DURATION_MS = {
  revealLanding: 1_400,
  revealApp: 450,
  heroReveal: 1_600,
  heroLineGap: 250,
  stagger: 50,
  cover: 850,
  pop: 600,
  count: 1_750,
  hover: 400,
  colour: 300,
} as const

export const SPRING = {
  rise: { stiffness: 160, damping: 50, mass: 1.2 },
} as const

/** Rise distance for reveals, in px. */
export const REVEAL_RISE_PX = 28
