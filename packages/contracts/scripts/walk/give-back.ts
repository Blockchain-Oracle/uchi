// Gives an expired held order back from the deployer: anyone may call refundExpired after deliverBy.
import { UCHI_CONTRACTS } from "@uchi/config"
import type { Hex } from "viem"
import { abiOf, send, txLink, wallet } from "../lib/chain.ts"
import { keyOf } from "../lib/keys.ts"

const orderId = process.argv[2] as Hex
const r = await send(wallet(keyOf("deployer")), {
  to: UCHI_CONTRACTS.billEscrow.address,
  abi: abiOf("BillEscrow"),
  functionName: "refundExpired",
  args: [orderId],
})
console.log(r.status, txLink(r.transactionHash))
