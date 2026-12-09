// Sponsored UserOperations from a passkey account through QDay's bundler (EntryPoint v0.7): estimate, the
// paymaster's signature over the final gas, the passkey's signature over the operation, send, wait.
import { AEVUM_BUNDLER_URL, AEVUM_CONTRACTS } from "@uchi/config"
import {
  type Abi,
  type Address,
  concat,
  encodeAbiParameters,
  encodeFunctionData,
  type Hex,
  numberToHex,
  pad,
  parseAbi,
  toHex,
} from "viem"
import { sign } from "viem/accounts"
import { type Call, client, encode } from "./chain.ts"
import { type Passkey, webauthnSign } from "./passkey.ts"

const EP = AEVUM_CONTRACTS.entryPoint as Address
const epAbi = parseAbi([
  "function getNonce(address sender, uint192 key) view returns (uint256)",
  "struct PackedUserOperation { address sender; uint256 nonce; bytes initCode; bytes callData; bytes32 accountGasLimits; uint256 preVerificationGas; bytes32 gasFees; bytes paymasterAndData; bytes signature; }",
  "function getUserOpHash(PackedUserOperation userOp) view returns (bytes32)",
])
const pmAbi = parseAbi([
  "struct PackedUserOperation { address sender; uint256 nonce; bytes initCode; bytes callData; bytes32 accountGasLimits; uint256 preVerificationGas; bytes32 gasFees; bytes paymasterAndData; bytes signature; }",
  "function sponsorHash(PackedUserOperation userOp, uint48 validAfter, uint48 validUntil) view returns (bytes32)",
])
const executeAbi = parseAbi(["function execute(bytes32 mode, bytes executionData) payable"])
/** ERC-7579 mode: call type batch (0x01), default execution. */
const BATCH_MODE = pad("0x01", { dir: "right", size: 32 })

/** Margins that held on this bundler (pre-verification +10%, verification +25%, call +20%). */
const pct = (x: bigint, p: bigint) => (x * (100n + p)) / 100n
const PAYMASTER_VERIFICATION_MIN = 150_000n
const SEND_TIMEOUT_MS = 20_000
const RECEIPT_TIMEOUT_MS = 120_000

type RpcOp = {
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

let rpcId = 0
async function bundler<T>(method: string, params: unknown[]): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(AEVUM_BUNDLER_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    }).catch((e: unknown) => ({ error: e }) as const)
    if ("error" in res) {
      if (attempt < 3) continue
      throw res.error
    }
    const body = (await res.json()) as {
      result?: T
      error?: { code: number; message: string; data?: unknown }
    }
    if (body.error) {
      // Its own node timing out or throttling is not a verdict: ask again with the same bytes.
      if ((body.error.code === -32603 || body.error.code === -32504) && attempt < 3) continue
      throw new Error(
        `${method}: ${body.error.code} ${body.error.message} ${JSON.stringify(body.error.data ?? "")}`,
      )
    }
    return body.result as T
  }
}

function packed(op: RpcOp) {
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

/** The account's batch: every call runs from the account, all or nothing. */
export function batch(calls: Call[]): Hex {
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
    [calls.map((c) => ({ target: c.to, value: c.value ?? 0n, callData: encode(c) }))],
  )
  return encodeFunctionData({
    abi: executeAbi,
    functionName: "execute",
    args: [BATCH_MODE, executions],
  })
}

export type SentOp = {
  userOpHash: Hex
  transactionHash: Hex
  success: boolean
  actualGasCost: bigint
}

export async function sendUserOp(opts: {
  sender: Address
  passkey: Passkey
  paymaster: Address
  paymasterSignerKey: Hex
  calls: Call[]
  /** The factory call when the account doesn't exist yet. */
  create?: { factory: Address; abi: Abi; qx: Hex; qy: Hex; salt: bigint }
}): Promise<SentOp> {
  const { sender, passkey, paymaster, paymasterSignerKey, calls, create } = opts
  const nonce = await client.readContract({
    address: EP,
    abi: epAbi,
    functionName: "getNonce",
    args: [sender, 0n],
  })
  const block = await client.getBlock({ blockTag: "latest" })
  const tip = pct(BigInt(await bundler<Hex>("rundler_maxPriorityFeePerGas", [])), 10n)
  const maxFee = 2n * (block.baseFeePerGas ?? 0n) + tip
  const validUntil = Number(block.timestamp) + 600

  const op: RpcOp = {
    sender,
    nonce: numberToHex(nonce),
    ...(create
      ? {
          factory: create.factory,
          factoryData: encodeFunctionData({
            abi: create.abi,
            functionName: "createAccount",
            args: [create.qx, create.qy, create.salt],
          }),
        }
      : {}),
    callData: batch(calls),
    callGasLimit: numberToHex(500_000),
    verificationGasLimit: numberToHex(1_500_000),
    preVerificationGas: numberToHex(100_000),
    maxFeePerGas: numberToHex(maxFee),
    maxPriorityFeePerGas: numberToHex(tip),
    paymaster,
    paymasterVerificationGasLimit: numberToHex(PAYMASTER_VERIFICATION_MIN),
    paymasterPostOpGasLimit: "0x0",
    paymasterData: "0x",
    signature: "0x",
  }
  const sponsor = async () => {
    const hash = await client.readContract({
      address: paymaster,
      abi: pmAbi,
      functionName: "sponsorHash",
      args: [packed({ ...op, paymasterData: "0x" }), 0, validUntil],
    })
    const sig = await sign({ hash, privateKey: paymasterSignerKey, to: "hex" })
    op.paymasterData = concat([toHex(0, { size: 6 }), toHex(validUntil, { size: 6 }), sig])
  }

  // Estimate with real-format signatures (a stale sponsorship and a passkey signature over nothing cost the same gas).
  await sponsor()
  op.signature = webauthnSign(passkey, `0x${"00".repeat(32)}`)
  const est = await bundler<{
    preVerificationGas: Hex
    verificationGasLimit: Hex
    callGasLimit: Hex
    paymasterVerificationGasLimit?: Hex
  }>("eth_estimateUserOperationGas", [op, EP])
  op.preVerificationGas = numberToHex(pct(BigInt(est.preVerificationGas), 10n))
  op.verificationGasLimit = numberToHex(pct(BigInt(est.verificationGasLimit), 25n))
  op.callGasLimit = numberToHex(pct(BigInt(est.callGasLimit), 20n))
  const pmv = est.paymasterVerificationGasLimit
    ? pct(BigInt(est.paymasterVerificationGasLimit), 25n)
    : 0n
  op.paymasterVerificationGasLimit = numberToHex(
    pmv > PAYMASTER_VERIFICATION_MIN ? pmv : PAYMASTER_VERIFICATION_MIN,
  )

  // Sign for real: the paymaster over the final gas, then the passkey over the whole operation.
  await sponsor()
  const userOpHash = await client.readContract({
    address: EP,
    abi: epAbi,
    functionName: "getUserOpHash",
    args: [packed(op)],
  })
  op.signature = webauthnSign(passkey, userOpHash)

  const sent = await bundler<Hex>("eth_sendUserOperation", [op, EP])
  if (sent.toLowerCase() !== userOpHash.toLowerCase())
    throw new Error(`bundler returned ${sent}, expected ${userOpHash}`)
  const deadline = Date.now() + RECEIPT_TIMEOUT_MS
  while (Date.now() < deadline) {
    const r = await bundler<{
      success: boolean
      actualGasCost: Hex
      receipt: { transactionHash: Hex }
    } | null>("eth_getUserOperationReceipt", [userOpHash])
    if (r) {
      await client.waitForTransactionReceipt({ hash: r.receipt.transactionHash })
      return {
        userOpHash,
        transactionHash: r.receipt.transactionHash,
        success: r.success,
        actualGasCost: BigInt(r.actualGasCost),
      }
    }
    await new Promise((res) => setTimeout(res, 1_000))
  }
  throw new Error(`no receipt for ${userOpHash} after ${RECEIPT_TIMEOUT_MS / 1000}s`)
}
