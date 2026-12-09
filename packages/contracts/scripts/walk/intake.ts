// Pauses or reopens BillEscrow's intake from the deployer: `tsx scripts/walk/intake.ts pause|unpause`.
// Paused, new orders are refused while held ones can still be released, refunded or taken back.
import { UCHI_CONTRACTS } from "@uchi/config"
import { abiOf, client, send, txLink, wallet } from "../lib/chain.ts"
import { keyOf } from "../lib/keys.ts"

const what = process.argv[2]
if (what !== "pause" && what !== "unpause") throw new Error("say pause or unpause")
const escrow = { address: UCHI_CONTRACTS.billEscrow.address, abi: abiOf("BillEscrow") }
const r = await send(wallet(keyOf("deployer")), {
  to: escrow.address,
  abi: escrow.abi,
  functionName: what === "pause" ? "pauseIntake" : "unpauseIntake",
})
const paused = await client.readContract({ ...escrow, functionName: "intakePaused" })
console.log(r.status, "intakePaused =", paused, txLink(r.transactionHash))
