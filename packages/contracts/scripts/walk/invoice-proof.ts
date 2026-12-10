#!/usr/bin/env tsx
// The invoice's steps on Aevum, for the landing's proof (acceptance/S07.md D-S07-8): the contract walk's passkey
// account signs two invoices of $0.01; its outside wallet pays the first (paid once), pays it again (refused,
// mined), and pays the second after the account cancelled it (refused, mined). The cent is borrowed from the
// treasury and sent back. Each step is kept in deploy/walk-44005.json; a re-run skips what is done.
//   pnpm --filter @uchi/contracts invoice:proof
import { randomBytes } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  type ChainInvoice,
  INVOICE_TYPE_STRING,
  invoiceArg,
  invoiceIdOf,
  invoiceStructHash,
  invoicesSeparator,
} from "@uchi/chain"
import { AEVUM_CHAIN_ID, AEVUM_CONTRACTS, UCHI_ADDRESSES, UCHI_CONTRACTS } from "@uchi/config"
import { type Address, erc20Abi, type Hex, keccak256, stringToHex } from "viem"
import { abiOf, client, now, send, sendRefused, txLink, wallet } from "../lib/chain.ts"
import { keyOf, walkKeys } from "../lib/keys.ts"
import { erc7739Sign, passkeyOf } from "../lib/passkey.ts"
import { sendUserOp } from "../lib/userop.ts"

const root = new URL("../..", import.meta.url).pathname
const stateFile = join(root, `deploy/walk-${AEVUM_CHAIN_ID}.json`)
type Step = { check: string; what: string; tx?: Hex; userOp?: Hex; refusal?: string }
const state = JSON.parse(readFileSync(stateFile, "utf8")) as {
  steps: Record<string, Step>
  data: Record<string, unknown> & { allow1: { account: Address } }
}
const save = () => writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`)
const done = (name: string) => state.steps[name]
const record = (name: string, step: Step) => {
  state.steps[name] = step
  save()
  console.log(`${name}: ${step.what}${step.tx ? ` ${txLink(step.tx)}` : ""}`)
}

const CENT = 10_000n
const tusd8 = AEVUM_CONTRACTS.tusd8 as Address
const invoices = UCHI_CONTRACTS.invoices.address as Address
const invoicesAbi = abiOf("Invoices")
const issuer = state.data.allow1.account
const keys = walkKeys()
const passkey = passkeyOf(keys.passkey)
const payer = wallet(keys.payer)
const treasury = wallet(keyOf("treasury"))

/** One invoice from the walk's account, remembered so a re-run signs nothing new. */
async function invoiceOf(name: string, note: string): Promise<{ inv: ChainInvoice; sig: Hex }> {
  const kept = state.data[name] as { inv: Record<string, string>; sig: Hex } | undefined
  if (kept)
    return {
      inv: {
        issuer: kept.inv.issuer as Address,
        amount: BigInt(kept.inv.amount as string),
        contentHash: kept.inv.contentHash as Hex,
        issuedAt: Number(kept.inv.issuedAt),
        dueAt: Number(kept.inv.dueAt),
        replaces: kept.inv.replaces as Hex,
        epoch: BigInt(kept.inv.epoch as string),
        salt: kept.inv.salt as Hex,
      },
      sig: kept.sig,
    }
  const t = Number(await now())
  const epoch = (await client.readContract({
    address: invoices,
    abi: invoicesAbi,
    functionName: "epochOf",
    args: [issuer],
  })) as bigint
  const inv: ChainInvoice = {
    issuer,
    amount: CENT,
    contentHash: keccak256(stringToHex(note)),
    issuedAt: t,
    dueAt: t + 7 * 24 * 3600,
    replaces: `0x${"00".repeat(32)}`,
    epoch,
    salt: `0x${randomBytes(32).toString("hex")}`,
  }
  const sig = erc7739Sign(
    passkey,
    issuer,
    AEVUM_CHAIN_ID,
    invoicesSeparator(),
    invoiceStructHash(inv),
    INVOICE_TYPE_STRING,
  )
  state.data[name] = {
    inv: Object.fromEntries(Object.entries(inv).map(([k, v]) => [k, String(v)])),
    sig,
  }
  save()
  return { inv, sig }
}

const first = await invoiceOf("invoiceA", "Uchi walk proof · invoice A · $0.01")
const second = await invoiceOf("invoiceB", "Uchi walk proof · invoice B · $0.01")
console.log("invoice A", invoiceIdOf(first.inv))
console.log("invoice B", invoiceIdOf(second.inv))

// the cent the payer pays, lent by the treasury
if (!done("invoice:lend")) {
  const r = await send(treasury, {
    to: tusd8,
    abi: erc20Abi,
    functionName: "transfer",
    args: [payer.account.address, CENT],
  })
  record("invoice:lend", {
    check: "S07",
    what: "$0.01 lent by the treasury to the walk's wallet",
    tx: r.transactionHash,
  })
}

if (!done("invoice:paid")) {
  await send(payer, { to: tusd8, abi: erc20Abi, functionName: "approve", args: [invoices, CENT] })
  const r = await send(payer, {
    to: invoices,
    abi: invoicesAbi,
    functionName: "pay",
    args: [invoiceArg(first.inv), first.sig],
  })
  if (r.status !== "success") throw new Error("paying invoice A failed")
  record("invoice:paid", {
    check: "S07",
    what: "invoice A paid once, straight to its sender, after Aevum checked the passkey's signature",
    tx: r.transactionHash,
  })
}

if (!done("invoice:paidAgain")) {
  const { receipt, error } = await sendRefused(
    payer,
    {
      to: invoices,
      abi: invoicesAbi,
      functionName: "pay",
      args: [invoiceArg(first.inv), first.sig],
    },
    "AlreadyPaid",
  )
  record("invoice:paidAgain", {
    check: "S07",
    what: "invoice A paid again: refused, nothing moved",
    tx: receipt.transactionHash,
    refusal: error.name,
  })
}

if (!done("invoice:cancel")) {
  const op = await sendUserOp({
    sender: issuer,
    passkey,
    paymaster: UCHI_CONTRACTS.paymaster.address as Address,
    paymasterSignerKey: keyOf("paymasterSigner"),
    calls: [
      { to: invoices, abi: invoicesAbi, functionName: "cancel", args: [invoiceIdOf(second.inv)] },
    ],
  })
  if (!op.success) throw new Error("cancelling invoice B failed")
  record("invoice:cancel", {
    check: "S07",
    what: "invoice B cancelled by its sender's passkey",
    tx: op.transactionHash,
    userOp: op.userOpHash,
  })
}

if (!done("invoice:payCancelled")) {
  const { receipt, error } = await sendRefused(
    payer,
    {
      to: invoices,
      abi: invoicesAbi,
      functionName: "pay",
      args: [invoiceArg(second.inv), second.sig],
    },
    "Cancelled",
  )
  record("invoice:payCancelled", {
    check: "S07",
    what: "invoice B paid after it was cancelled: refused, nothing moved",
    tx: receipt.transactionHash,
    refusal: error.name,
  })
}

// the cent goes back: the sender's account returns it to the treasury, and the payer's approval is cleared
const held = (await client.readContract({
  address: tusd8,
  abi: erc20Abi,
  functionName: "balanceOf",
  args: [issuer],
})) as bigint
if (held > 0n && !done("invoice:back")) {
  const op = await sendUserOp({
    sender: issuer,
    passkey,
    paymaster: UCHI_CONTRACTS.paymaster.address as Address,
    paymasterSignerKey: keyOf("paymasterSigner"),
    calls: [
      {
        to: tusd8,
        abi: erc20Abi,
        functionName: "transfer",
        args: [UCHI_ADDRESSES.treasury as Address, held],
      },
    ],
  })
  if (!op.success) throw new Error("sending the cent back failed")
  record("invoice:back", {
    check: "S07",
    what: `$${Number(held) / 1e6} sent back to the treasury`,
    tx: op.transactionHash,
    userOp: op.userOpHash,
  })
}
const pool = await client.readContract({
  address: tusd8,
  abi: erc20Abi,
  functionName: "balanceOf",
  args: [UCHI_ADDRESSES.treasury as Address],
})
console.log("treasury holds", pool)
