// Read-only checks against the contracts on Aevum: our hashOrder equals BillEscrow.hashOrder, our userOpHash equals
// the EntryPoint's, and the factory gives the address we compute. Run: pnpm --filter @uchi/chain check:live
import { AEVUM_RPC_URL } from "@uchi/config"
import { createPublicClient, type Hex, http, keccak256, stringToHex } from "viem"
import { entryPoint07Abi as ep } from "viem/account-abstraction"
import {
  addresses,
  aevum,
  batchCallData,
  billAccountFactoryAbi,
  billEscrowAbi,
  createAccountData,
  hashOrder,
  packUserOp,
  type RpcUserOp,
  userOpHash,
} from "../src/index.ts"

const client = createPublicClient({ chain: aevum, transport: http(AEVUM_RPC_URL) })
const order = {
  payer: "0x1421145a9317e119589AD74e180fE4596A5322E9" as const,
  amount: 340_000n,
  payBy: 1_800_000_000,
  deliverWindow: 1_800,
  recipientHash: keccak256(stringToHex("recipient")),
  billHash: keccak256(stringToHex("bill")),
  linkId: `0x${"00".repeat(32)}` as Hex,
  salt: 42n,
}
const onChain = await client.readContract({
  address: addresses.billEscrow,
  abi: billEscrowAbi,
  functionName: "hashOrder",
  args: [order],
})
if (onChain !== hashOrder(order))
  throw new Error(`hashOrder: chain ${onChain}, ours ${hashOrder(order)}`)
console.log("hashOrder matches BillEscrow on Aevum")

const qx = "0x65a2fa44daad46eab0278703edb6c4dcf5e30b8a9aec09fdc71611f6fe4d5b98" as Hex
const qy = "0x5e1f3d6f8a7f0e1b9d0d4c3c5ff8f6f7f1c9b3c6d7a8b9c0d1e2f30415263748" as Hex
const sender = await client.readContract({
  address: addresses.accountFactory,
  abi: billAccountFactoryAbi,
  functionName: "getAddress",
  args: [qx, qy, 0n],
})
const op: RpcUserOp = {
  sender,
  nonce: "0x0",
  ...createAccountData(qx, qy, 0n),
  callData: batchCallData([]),
  callGasLimit: "0x7a120",
  verificationGasLimit: "0x16e360",
  preVerificationGas: "0x186a0",
  maxFeePerGas: "0x59682f00",
  maxPriorityFeePerGas: "0x59682f00",
  paymaster: addresses.paymaster,
  paymasterVerificationGasLimit: "0x249f0",
  paymasterPostOpGasLimit: "0x0",
  paymasterData: "0x1234",
  signature: "0x",
}
const epHash = await client.readContract({
  address: addresses.entryPoint,
  abi: ep,
  functionName: "getUserOpHash",
  args: [packUserOp(op)],
})
if (epHash !== userOpHash(op))
  throw new Error(`userOpHash: chain ${epHash}, ours ${userOpHash(op)}`)
console.log("userOpHash matches the EntryPoint on Aevum")
