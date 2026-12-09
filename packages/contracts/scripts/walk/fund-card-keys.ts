// Tops up the card keys' gas (tQDAY) from keys that hold more than they need: each hold costs about 0.0006.
//   tsx scripts/walk/fund-card-keys.ts
import { UCHI_ADDRESSES } from "@uchi/config"
import { type Address, formatEther, parseEther } from "viem"
import { client, txLink, wallet } from "../lib/chain.ts"
import { keyOf } from "../lib/keys.ts"

const plan: [from: "deployer" | "relayer", to: keyof typeof UCHI_ADDRESSES, eth: string][] = [
  ["deployer", "cardRelayer2", "0.017"],
  ["deployer", "cardRelayer3", "0.017"],
  ["deployer", "cardRelayer4", "0.017"],
  ["relayer", "cardRelayer1", "0.02"],
  ["relayer", "cardSettler", "0.02"],
]
for (const [from, to, eth] of plan) {
  const w = wallet(keyOf(from))
  const hash = await w.sendTransaction({
    to: UCHI_ADDRESSES[to] as Address,
    value: parseEther(eth),
  })
  await client.waitForTransactionReceipt({ hash })
  const bal = await client.getBalance({ address: UCHI_ADDRESSES[to] as Address })
  console.log(`${from} → ${to} ${eth}: now ${formatEther(bal)}  ${txLink(hash)}`)
}
