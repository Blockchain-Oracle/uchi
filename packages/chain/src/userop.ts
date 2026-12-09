/**
 * ERC-4337 v0.7 operations from a passkey account: the account's batch call, the factory call for a new account,
 * the packed form the EntryPoint and the paymaster hash, and the paymaster's data. Pure: no network here; the
 * server estimates, sponsors and sends (packages/services).
 */
import { AEVUM_CHAIN_ID } from "@uchi/config"
import {
  type Abi,
  type Address,
  concat,
  encodeAbiParameters,
  encodeFunctionData,
  type Hex,
  numberToHex,
  pad,
  toHex,
} from "viem"
import { getUserOperationHash } from "viem/account-abstraction"
import { billAccountAbi, billAccountFactoryAbi } from "./abis.generated.ts"
import { addresses } from "./aevum.ts"

/** An operation in the bundler's JSON-RPC form (v0.7, unpacked). Every number is hex. */
export type RpcUserOp = {
  sender: Address
  nonce: Hex
  factory?: Address
  factoryData?: Hex
  callData: Hex
  callGasLimit: Hex
  verificationGasLimit: Hex
  preVerificationGas: Hex
  maxFeePerGas: Hex
  maxPriorityFeePerGas: Hex
  paymaster: Address
  paymasterVerificationGasLimit: Hex
  paymasterPostOpGasLimit: Hex
  paymasterData: Hex
  signature: Hex
}

export type Call = {
  to: Address
  abi: Abi
  functionName: string
  args?: readonly unknown[]
  value?: bigint
}

/** ERC-7579 mode: call type batch (0x01), default execution. */
const BATCH_MODE = pad("0x01", { dir: "right", size: 32 })

/** The account's batch: every call runs from the account, all or nothing. */
export function batchCallData(calls: readonly Call[]): Hex {
  const executions = encodeAbiParameters(
    [
      {
        type: "tuple[]",
        components: [
          { name: "target", type: "address" },
          { name: "value", type: "uint256" },
          { name: "callData", type: "bytes" },
        ],
      },
    ],
    [
      calls.map((c) => ({
        target: c.to,
        value: c.value ?? 0n,
        callData: encodeFunctionData({
          abi: c.abi,
          functionName: c.functionName,
          args: c.args ?? [],
        }),
      })),
    ],
  )
  return encodeFunctionData({
    abi: billAccountAbi,
    functionName: "execute",
    args: [BATCH_MODE, executions],
  })
}

/** The factory call that makes the account in the same operation (initCode), for an account with no code yet. */
export function createAccountData(
  qx: Hex,
  qy: Hex,
  salt: bigint,
): { factory: Address; factoryData: Hex } {
  return {
    factory: addresses.accountFactory,
    factoryData: encodeFunctionData({
      abi: billAccountFactoryAbi,
      functionName: "createAccount",
      args: [qx, qy, salt],
    }),
  }
}

/** The packed operation (PackedUserOperation) the EntryPoint and the paymaster's `sponsorHash` read. */
export function packUserOp(op: RpcUserOp) {
  return {
    sender: op.sender,
    nonce: BigInt(op.nonce),
    initCode: op.factory ? concat([op.factory, op.factoryData ?? "0x"]) : ("0x" as Hex),
    callData: op.callData,
    accountGasLimits: concat([
      pad(op.verificationGasLimit, { size: 16 }),
      pad(op.callGasLimit, { size: 16 }),
    ]),
    preVerificationGas: BigInt(op.preVerificationGas),
    gasFees: concat([
      pad(op.maxPriorityFeePerGas, { size: 16 }),
      pad(op.maxFeePerGas, { size: 16 }),
    ]),
    paymasterAndData: concat([
      op.paymaster,
      pad(op.paymasterVerificationGasLimit, { size: 16 }),
      pad(op.paymasterPostOpGasLimit, { size: 16 }),
      op.paymasterData,
    ]),
    signature: op.signature,
  }
}

/** The hash the passkey signs: equal to `EntryPoint.getUserOpHash(op)` on Aevum. */
export function userOpHash(op: RpcUserOp): Hex {
  return getUserOperationHash({
    chainId: AEVUM_CHAIN_ID,
    entryPointAddress: addresses.entryPoint,
    entryPointVersion: "0.7",
    userOperation: {
      sender: op.sender,
      nonce: BigInt(op.nonce),
      factory: op.factory,
      factoryData: op.factoryData,
      callData: op.callData,
      callGasLimit: BigInt(op.callGasLimit),
      verificationGasLimit: BigInt(op.verificationGasLimit),
      preVerificationGas: BigInt(op.preVerificationGas),
      maxFeePerGas: BigInt(op.maxFeePerGas),
      maxPriorityFeePerGas: BigInt(op.maxPriorityFeePerGas),
      paymaster: op.paymaster,
      paymasterVerificationGasLimit: BigInt(op.paymasterVerificationGasLimit),
      paymasterPostOpGasLimit: BigInt(op.paymasterPostOpGasLimit),
      paymasterData: op.paymasterData,
      signature: op.signature,
    },
  })
}

/** BillPaymaster's data: `validAfter (6 bytes) ‖ validUntil (6 bytes) ‖ ECDSA signature`. */
export function paymasterData(validAfter: number, validUntil: number, signature: Hex): Hex {
  return concat([toHex(validAfter, { size: 6 }), toHex(validUntil, { size: 6 }), signature])
}

export const hexInt = (n: bigint | number) => numberToHex(n)

/** Adds `percent` to a gas figure. */
export const withMargin = (x: bigint, percent: bigint) => (x * (100n + percent)) / 100n
