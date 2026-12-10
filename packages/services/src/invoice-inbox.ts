import { addresses, invoiceArg, invoiceInboxesAbi } from "@uchi/chain"
import { INVOICE_INBOX_READ_MS, INVOICE_INBOX_SWEEP_DAYS } from "@uchi/config"
import { type Db, invoice } from "@uchi/db"
import { and, eq, gt, inArray, isNotNull } from "drizzle-orm"
import { type Address, erc20Abi, getAddress, type Hex, parseAbiItem } from "viem"
import { publicClient } from "./chain.ts"
import { chainInvoiceOf, settleInvoicePaid } from "./invoices.ts"
import { enqueue, QUEUES } from "./jobs.ts"
import { LaneBusy, Refused, send } from "./lanes.ts"
import { notify, topics } from "./notify.ts"

/**
 * Paying an invoice by plain transfer (S07, Abu on 10 Dec: "what if I just transfer to this address?"). Every signed
 * invoice has its own address on Aevum, made by `InvoiceInboxes` with CREATE2 from the invoice's id, so it is known
 * (on the page, as a QR, on the PDF) before anything exists there. Anyone sends the total there from any wallet or
 * exchange; the worker sees it and pays the invoice through `Invoices`, which checks the issuer's signature first as
 * for any other way to pay. Anything above the total, and anything sent after it can't be paid, reaches only the
 * issuer: the contract allows nothing else.
 */

const inboxes = new Map<string, Address>()

/** The invoice's own address (never changes, so it is kept for the process's life). */
export async function inboxOf(chainId: string): Promise<Address> {
  const key = chainId.toLowerCase()
  const known = inboxes.get(key)
  if (known) return known
  const at = await publicClient().readContract({
    address: addresses.invoiceInboxes,
    abi: invoiceInboxesAbi,
    functionName: "inboxOf",
    args: [key as Hex],
  })
  inboxes.set(key, at)
  return at
}

const received = new Map<string, { at: number; value: bigint }>()

/** How much has arrived at the invoice's address so far, read again at most every few seconds. */
export async function inboxReceived(address: Address): Promise<bigint> {
  const key = address.toLowerCase()
  const r = received.get(key)
  if (r && Date.now() - r.at < INVOICE_INBOX_READ_MS) return r.value
  const value = await publicClient().readContract({
    address: addresses.tusd8,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [address],
  })
  received.set(key, { at: Date.now(), value })
  return value
}

/** What the payer's page shows for paying by transfer: the address and what has arrived. */
export async function inboxView(
  chainId: string | null,
): Promise<{ address: string; received: string } | null> {
  if (!chainId) return null
  try {
    const address = await inboxOf(chainId)
    return { address, received: (await inboxReceived(address)).toString() }
  } catch {
    return null
  }
}

async function balances(list: Address[]): Promise<bigint[]> {
  if (!list.length) return []
  const out = await publicClient().multicall({
    contracts: list.map((a) => ({
      address: addresses.tusd8,
      abi: erc20Abi,
      functionName: "balanceOf" as const,
      args: [a] as const,
    })),
    allowFailure: true,
  })
  return out.map((r) => (r.status === "success" ? (r.result as bigint) : 0n))
}

/**
 * Every 15 s from the sweep: an open invoice whose address holds its total is paid through it; one that was paid
 * another way, cancelled or replaced in the last few days, with money still at its address, has it swept to its
 * issuer.
 */
export async function followInvoiceInboxes(db: Db, now = Date.now()): Promise<void> {
  const open = await db
    .select({ id: invoice.id, chainId: invoice.chainId, amount: invoice.amount })
    .from(invoice)
    .where(
      and(eq(invoice.status, "open"), isNotNull(invoice.chainId), isNotNull(invoice.signature)),
    )
    .limit(300)
  const closed = await db
    .select({ id: invoice.id, chainId: invoice.chainId })
    .from(invoice)
    .where(
      and(
        inArray(invoice.status, ["paid", "cancelled", "refunded"]),
        isNotNull(invoice.chainId),
        gt(invoice.updatedAt, new Date(now - INVOICE_INBOX_SWEEP_DAYS * 86_400_000)),
      ),
    )
    .limit(300)
  const rows = [
    ...open.map((r) => ({
      id: r.id,
      chainId: r.chainId as string,
      total: r.amount ?? 0n,
      open: true,
    })),
    ...closed.map((r) => ({ id: r.id, chainId: r.chainId as string, total: 0n, open: false })),
  ]
  if (!rows.length) return
  const at = await Promise.all(rows.map((r) => inboxOf(r.chainId)))
  const held = await balances(at)
  for (const [i, r] of rows.entries()) {
    const have = held[i] ?? 0n
    const key = (at[i] as Address).toLowerCase()
    const before = received.get(key)?.value
    received.set(key, { at: Date.now(), value: have })
    if (have === 0n) continue
    if (r.open && r.total > 0n && have >= r.total) {
      await enqueue(
        QUEUES.relay,
        { kind: "invoice-inbox", id: r.id },
        { singletonKey: `inbox:${r.id}` },
      )
    } else if (r.open) {
      // part of the total: the page shows what arrived (told once per change); the rest pays it
      if (before !== have) await notify(db, topics.invoice(r.id))
    } else {
      await enqueue(
        QUEUES.relay,
        { kind: "invoice-inbox-sweep", id: r.id },
        { singletonKey: `inbox-sweep:${r.id}` },
      )
    }
  }
}

const TRANSFER = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
)

/** Who sent the money that paid it: the last transfer into its address (Aevum serves 1,000 blocks a read). */
export async function senderTo(address: Address): Promise<Address | null> {
  try {
    const head = await publicClient().getBlockNumber()
    const logs = await publicClient().getLogs({
      address: addresses.tusd8,
      event: TRANSFER,
      args: { to: address },
      fromBlock: head > 990n ? head - 990n : 0n,
      toBlock: head,
    })
    const last = logs.at(-1)
    return last?.args.from ? getAddress(last.args.from) : null
  } catch {
    return null
  }
}

/** The worker pays an invoice from its address on the relayer lane; the chain refuses a second payment for free. */
/** The chain names an invoice's own address as its payer when it was paid by transfer: the person is its sender. */
export async function payerBehind(chainId: string, payer: string): Promise<string> {
  try {
    const at = await inboxOf(chainId)
    if (at.toLowerCase() !== payer.toLowerCase()) return payer
    return (await senderTo(at)) ?? payer
  } catch {
    return payer
  }
}

export async function invoiceInboxWork(
  db: Db,
  id: string,
  action: "pay" | "sweep",
  now = Date.now(),
): Promise<void> {
  const [r] = await db.select().from(invoice).where(eq(invoice.id, id))
  if (!r?.chainId || !r.signature) return
  if (action === "pay" && r.status !== "open") return
  const inv = chainInvoiceOf(r)
  if (!inv) return
  const address = await inboxOf(r.chainId)
  try {
    const sent =
      action === "pay"
        ? await send(
            db,
            "relayer",
            {
              to: addresses.invoiceInboxes,
              abi: invoiceInboxesAbi,
              functionName: "pay",
              args: [invoiceArg(inv), r.signature as Hex],
            },
            { purpose: "invoice_inbox", subject: id },
          )
        : await send(
            db,
            "relayer",
            {
              to: addresses.invoiceInboxes,
              abi: invoiceInboxesAbi,
              functionName: "sweep",
              args: [invoiceArg(inv)],
            },
            { purpose: "invoice_inbox_sweep", subject: id },
          )
    received.delete(address.toLowerCase())
    if (action === "pay" && sent.status === "mined") {
      // the chain names the inbox as the payer; the person is whoever sent the money there
      const from = await senderTo(address)
      await settleInvoicePaid(db, id, {
        payer: from ?? address,
        payerAccountId: null,
        tx: sent.hash,
        at: new Date(now),
      })
    }
  } catch (e) {
    if (e instanceof LaneBusy) throw e
    if (!(e instanceof Refused)) throw e
    // not enough yet, or the invoice can't be paid: the next pass reads it again
    console.error(`invoice ${id} inbox ${action} refused: ${e.errorName}`)
  }
  await notify(db, topics.invoice(id))
}
