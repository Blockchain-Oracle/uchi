// Moves what the walk's throwaway account still holds into the starter pool (treasury), through the paymaster.
// The walk is done; its leftover test dollars fund new accounts' starter grants (acceptance/S02.md D-S02-5).
import { AEVUM_CONTRACTS, UCHI_ADDRESSES, UCHI_CONTRACTS } from "@uchi/config"
import { erc20Abi } from "viem"
import { client, txLink } from "../lib/chain.ts"
import { keyOf, walkKeys } from "../lib/keys.ts"
import { passkeyOf } from "../lib/passkey.ts"
import { sendUserOp } from "../lib/userop.ts"

const account = "0x2dC3607567C8E320fD215711A72746cfaeCac86B" as const
const has = await client.readContract({
  address: AEVUM_CONTRACTS.tusd8,
  abi: erc20Abi,
  functionName: "balanceOf",
  args: [account],
})
console.log("walk account holds", has)
if (has === 0n) process.exit(0)
const op = await sendUserOp({
  sender: account,
  passkey: passkeyOf(walkKeys().passkey),
  paymaster: UCHI_CONTRACTS.paymaster.address,
  paymasterSignerKey: keyOf("paymasterSigner"),
  calls: [
    {
      to: AEVUM_CONTRACTS.tusd8,
      abi: erc20Abi,
      functionName: "transfer",
      args: [UCHI_ADDRESSES.treasury, has],
    },
  ],
})
console.log(op.success ? "sent" : "FAILED", txLink(op.transactionHash))
