import assert from "node:assert/strict"
import { test } from "node:test"
import { concat, type Hex, keccak256, toHex } from "viem"
import { billProofOf, billsRootOf, recipientLeaf } from "./allowance.ts"

/** OpenZeppelin's `MerkleProof.verify`: fold the proof into the leaf, each pair sorted. */
function verify(proof: Hex[], root: Hex, leaf: Hex): boolean {
  let h = leaf
  for (const p of proof)
    h = h.toLowerCase() < p.toLowerCase() ? keccak256(concat([h, p])) : keccak256(concat([p, h]))
  return h === root
}

const bill = (i: number) => keccak256(toHex(`bill-${i}`))

test("every chosen bill proves into the root; any other bill doesn't", () => {
  for (let n = 1; n <= 7; n++) {
    const bills = Array.from({ length: n }, (_, i) => bill(i))
    const root = billsRootOf(bills)
    for (const b of bills) {
      const proof = billProofOf(bills, b)
      assert.ok(proof, `proof for ${n} bills`)
      assert.ok(verify(proof, root, recipientLeaf(b)), `verifies for ${n} bills`)
    }
    assert.equal(billProofOf(bills, bill(99)), null)
  }
})

test("the root doesn't depend on the order bills were chosen in", () => {
  const bills = [bill(1), bill(2), bill(3)]
  assert.equal(billsRootOf(bills), billsRootOf([...bills].reverse()))
})

test("two bills: the walk's shape (sorted leaves, hashed once)", () => {
  const [a, b] = [recipientLeaf(bill(1)), recipientLeaf(bill(2))].sort() as [Hex, Hex]
  assert.equal(billsRootOf([bill(1), bill(2)]), keccak256(concat([a, b])))
})
