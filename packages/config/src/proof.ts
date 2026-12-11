/**
 * Real transactions on Aevum testnet from the contract walk of 9 Dec (`packages/contracts/deploy/walk-44005.json`):
 * the landing links each step of a bill and of a card purchase to the one that did it, so anyone can check.
 */
export const WALK_PROOF = {
  billHeld: "0xf92b30a73e9785381253e7c55f34474f8bbc9ead5b8f65ac6c111b556eb9f41e",
  billDelivered: "0x5ad03fd60135a476ceb8073dd07d4370908d19d95ba73f37746da387255cd3eb",
  billFailedBack: "0x88e1bb2cdd27c31ca7f2999cecffb931145340919f321912b6b1ff0d9760986d",
  billLateBack: "0x7ea2e27f3e3eb0e3d072f6ad5b8595c4e88a830aedd19cc33fc6d4e27fa16295",
  cardHeld: "0x500bad6a33bbb805913fb98fade8bad5d8203fbcc8b738980be67fa995bcdc41",
  cardLateBack: "0x2f84cda05e14d176e49aab58888dcd189a721852093e5dbfe85111bc741b6477",
  /** An invoice of $0.01 (`scripts/walk/invoice-proof.ts`, 10 Dec): paid once, paid again, paid after a cancel. */
  invoicePaid: "0xb22ef40567573f0d657a560981f8b25faf266b948f4733a497bd23d9cc6776c0",
  invoicePaidAgain: "0x3d9ac9c748b158106ff73a47012b48de4dc119211b6c895559df4f1648ea6245",
  invoicePayCancelled: "0x01a19b2c3067375a40582e9e863a7dbb09af30bd30d2b30a81fcf0bcaaaa9308",
} as const

/**
 * Card holds timed on Aevum on 9 Dec (`packages/contracts/deploy/time-hold-44005.json`): 20 holds sent from Lagos
 * over the public RPC, each mined before the answer. The card issuer waits 6 s for that answer.
 */
export const CARD_HOLD_TIMING = {
  runs: 20,
  medianMs: 2011,
  worstMs: 3032,
  issuerWaitMs: 6000,
} as const

/**
 * An AI app paying inside its allowance, walked on Aevum on 10 Dec (`context/acceptance/S05.md`): each refusal is a
 * mined, failed transaction that Aevum itself refused, and Stop is one transaction from the chat.
 */
export const AGENT_PROOF = {
  overLimit: "0x0d5674ce83471b9006674bf35afcc9282c8aef1d79677e16ab93d2b53c9260b5",
  newMeter: "0xddaa35133b242508de256700790f74fde202f7bdd32993ed37e90e3b42d3c61c",
  shopKindOff: "0xc5e6c47c183b3f68e49ab285c6aed34f3b39d487e551e72e8ed4400d119fa060",
  stopped: "0xbc11b400ea49f5420f673da04b62584e0c08c91f80681115a95cb01d3480ebf2",
} as const

/**
 * The demo film on YouTube (recorded and published 11 Dec, 4:03 as YouTube shows it), played on /demo. Chapters start on Abu's first word
 * of each part (seconds into the film). `proof` is what the film recorded on Aevum that day, each mined: Mum's meter
 * held then delivered, Claude's allowance approved, refused over its cap (a failed transaction Aevum itself refused),
 * then stopped.
 */
export const DEMO_FILM = {
  videoId: "VlhRsccLvvo",
  seconds: 243,
  recorded: "2026-12-11",
  chapters: [
    { at: 0, key: "intro" },
    { at: 25, key: "why" },
    { at: 46, key: "parts" },
    { at: 61, key: "paid" },
    { at: 80, key: "bills" },
    { at: 107, key: "held" },
    { at: 124, key: "delivered" },
    { at: 135, key: "card" },
    { at: 159, key: "someone" },
    { at: 176, key: "refused" },
    { at: 189, key: "money" },
    { at: 224, key: "try" },
  ],
  proof: [
    { key: "held", tx: "0x1138d4fd029270cfab6cd53ca3416986a60c6e5b74dfc59b31404f679d5b4ec1" },
    { key: "delivered", tx: "0x4ab47225115d5162215468ddcfbab90474a92afa457dca12dfd111e8b72b0528" },
    { key: "allowed", tx: "0x0850ae684a88cb13aba512bef08dad444d1bc5db9d586ff999b31e37cf6e8f69" },
    { key: "refused", tx: "0x78ba28a958dff492eb71ac584190f4d33e3c588555ba43d171bc5919fe886817" },
    { key: "stopped", tx: "0x3aa6b8f6ed635c28f5e261d9b9a9788a9562c99b0a6f1504d93173ed0baf6330" },
  ],
} as const
