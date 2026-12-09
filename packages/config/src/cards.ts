/**
 * The card: the issuer, the gateway's clock and the test network's purchase sizes. Research and the live check:
 * `context/10-build/research/cards.md`.
 */

/** Lithic's API, by environment. The entry runs on the test system only. */
export const LITHIC_API = {
  sandbox: "https://sandbox.lithic.com/v1",
  live: "https://api.lithic.com/v1",
} as const
export type LithicEnv = keyof typeof LITHIC_API

/** Where the gateway answers on the app's host (Lithic's approval address is `${this}/authorize`). */
export const CARD_GATEWAY_PREFIX = "/api/cards/lithic"

/** Lithic waits 6 s for an answer; we decide within this, mined hold or decline. */
export const CARD_DECIDE_MS = 4_500
/** The gateway's own port inside its container. */
export const CARD_GATEWAY_PORT = 3500

/**
 * Kinds of shop from the card network's merchant category codes (ISO 18245), as inclusive ranges. A code in no
 * range is "everything else". Gambling and cash are always off (`SHOP_KINDS_ALWAYS_OFF`).
 */
export const SHOP_KIND_CODES: Record<
  "subscriptions" | "groceries" | "foodAndDrink" | "travel" | "gambling" | "cash",
  readonly (readonly [number, number])[]
> = {
  // streaming and cable, digital goods, apps and games, subscription sellers, online services
  subscriptions: [
    [4899, 4899],
    [5815, 5818],
    [5968, 5968],
    [7372, 7372],
  ],
  // groceries, shops, department stores, clothing, pharmacies, other retail
  groceries: [
    [5200, 5499],
    [5600, 5699],
    [5700, 5735],
    [5900, 5999],
  ],
  foodAndDrink: [[5811, 5814]],
  // airlines, car rental, hotels, transport, travel agents, tolls, fuel
  travel: [
    [3000, 3999],
    [4011, 4799],
    [5541, 5542],
    [7011, 7012],
    [7511, 7519],
  ],
  gambling: [
    [7800, 7802],
    [7995, 7995],
    [9406, 9406],
  ],
  // cash, quasi-cash, money transfer, stored value, crypto
  cash: [
    [4829, 4829],
    [6010, 6012],
    [6050, 6051],
    [6540, 6540],
  ],
}

/** Shops whose total can grow after the approval (tips, a final fuel or hotel bill): held with a margin. */
export const MARGIN_CODES: readonly (readonly [number, number])[] = [
  [5811, 5814], // restaurants and bars
  [4121, 4121], // taxis and ride-hailing
  [5541, 5542], // fuel
  [7011, 7011], // hotels
  [3501, 3999], // named hotel chains
  [7512, 7512], // car rental
  [3351, 3500], // named car rental firms
]
/** The margin, in basis points of the asked amount (Stripe's 20%). */
export const MARGIN_BPS = 2_000

/** A hold's life: how long a purchase waits for the shop to charge before it comes back by itself. */
export const CARD_HOLD_LIFE_TEST_S = 30 * 60
/** At most this many mined refusals per card per day (each costs gas); then declines come from the simulation. */
export const CARD_REFUSALS_PER_DAY = 5
/** How many cards one account may hold at once. */
export const CARDS_PER_ACCOUNT = 5

/** The hardened path of the card keys' parent: card `n`'s key is its non-hardened child `n`. */
export const CARD_KEYS_PATH = "m/44'/60'/7'"

/**
 * The Try panel's test purchases (test network): a shop, its kind's code and an amount in cents, small like the test
 * meters'. Gambling is always off, so the casino shows a refusal on Aevum whatever the card allows.
 */
export const CARD_TRY_PURCHASES = {
  groceries: { shop: "UCHI GROCER", mcc: "5411", cents: 25 },
  streaming: { shop: "UCHI STREAMING", mcc: "5815", cents: 10 },
  dinner: { shop: "UCHI DINER", mcc: "5812", cents: 20 },
  travel: { shop: "UCHI TAXI", mcc: "4121", cents: 15 },
  casino: { shop: "UCHI CASINO", mcc: "7995", cents: 10 },
} as const
