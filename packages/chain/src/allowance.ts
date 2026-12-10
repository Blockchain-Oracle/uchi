/**
 * An AI app's side of `Allowances` (acceptance/S05.md): the bills it may pay as a Merkle tree, and the `PayBill` the
 * agent key signs for each one. The tree matches OpenZeppelin's `MerkleProof` (pairs sorted, then hashed); each leaf
 * is the recipient hash hashed twice, as `Allowances.recipientLeaf`, so an inner node can never pass as a leaf.
 */
import { concat, encodeAbiParameters, type Hex, keccak256 } from "viem"
import { allowancesDomain } from "./card.ts"

export const PAY_BILL_TYPES = {
  PayBill: [
    { name: "allowanceId", type: "bytes32" },
    { name: "orderId", type: "bytes32" },
    { name: "amount", type: "uint128" },
    { name: "deadline", type: "uint256" },
  ],
} as const

/** `Allowances.recipientLeaf(recipientHash)`. */
export const recipientLeaf = (recipientHash: Hex): Hex =>
  keccak256(keccak256(encodeAbiParameters([{ type: "bytes32" }], [recipientHash])))

const pair = (a: Hex, b: Hex): Hex =>
  a.toLowerCase() < b.toLowerCase() ? keccak256(concat([a, b])) : keccak256(concat([b, a]))

/** Every level of the tree, leaves first (leaves sorted so the same bills always give the same root). */
function levels(recipientHashes: readonly Hex[]): Hex[][] {
  const leaves = [...new Set(recipientHashes.map((h) => h.toLowerCase() as Hex))]
    .map(recipientLeaf)
    .sort()
  if (leaves.length === 0) return []
  const out: Hex[][] = [leaves]
  while ((out.at(-1) as Hex[]).length > 1) {
    const level = out.at(-1) as Hex[]
    const next: Hex[] = []
    for (let i = 0; i < level.length; i += 2) {
      const a = level[i] as Hex
      const b = level[i + 1]
      // an odd node rises unpaired
      next.push(b ? pair(a, b) : a)
    }
    out.push(next)
  }
  return out
}

/** The root to put in the allowance; zero for no bills. */
export function billsRootOf(recipientHashes: readonly Hex[]): Hex {
  const l = levels(recipientHashes)
  return (l.at(-1)?.[0] ?? `0x${"0".repeat(64)}`) as Hex
}

/** The proof for one recipient, or null when it isn't in the tree (the chain will refuse it: `RecipientNotAllowed`). */
export function billProofOf(recipientHashes: readonly Hex[], recipientHash: Hex): Hex[] | null {
  const l = levels(recipientHashes)
  const leaf = recipientLeaf(recipientHash.toLowerCase() as Hex)
  let index = l[0]?.indexOf(leaf) ?? -1
  if (index < 0) return null
  const proof: Hex[] = []
  for (const level of l.slice(0, -1)) {
    const sibling = index % 2 === 0 ? level[index + 1] : level[index - 1]
    if (sibling) proof.push(sibling)
    index = Math.floor(index / 2)
  }
  return proof
}

/** What the agent key signs for one bill (viem `signTypedData` input). */
export function payBillTypedData(m: {
  allowanceId: Hex
  orderId: Hex
  amount: bigint
  deadline: bigint
}) {
  return {
    domain: allowancesDomain,
    types: PAY_BILL_TYPES,
    primaryType: "PayBill" as const,
    message: m,
  }
}
