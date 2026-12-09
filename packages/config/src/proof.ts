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
