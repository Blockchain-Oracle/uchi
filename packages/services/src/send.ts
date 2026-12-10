/**
 * Send: dollars out of a passkey account to any address on Aevum, with one Face ID. The server builds the one call
 * (`tUSD8.transfer`) from checked inputs, the passkey signs the operation's hash, and the paymaster pays the gas, as
 * for every other operation. The operation's hash is the send's id; its destination and amount ride on its row.
 */
import type { AssertionJSON, SendPreparedAnswer, SendView } from "@uchi/api"
import {
  addresses,
  challengeFromHash,
  encodePasskeySignature,
  fromBrowserAssertion,
  type RpcUserOp,
  verifyPasskeySignature,
} from "@uchi/chain"
import {
  AEVUM_CONTRACTS,
  ALARM_FLOORS,
  PASSKEY_TIMEOUT_MS,
  SPONSORED_OPS_PER_ACCOUNT_PER_DAY,
  SPONSORED_OPS_PER_DAY,
  UCHI_CONTRACTS,
} from "@uchi/config"
import { type ConditionId, can } from "@uchi/core"
import { type Db, payment, userOp } from "@uchi/db"
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm"
import { erc20Abi, getAddress, type Hex, zeroAddress } from "viem"
import type { z } from "zod"
import { passkeysOf, type Viewer } from "./auth.ts"
import {
  aevumStoppedSince,
  BundlerError,
  balanceOf,
  bundler,
  getUserOpReceipt,
  hasCode,
  headBlock,
  paymasterDeposit,
} from "./chain.ts"
import { env } from "./env.ts"
import { refundTarget, settleInvoiceRefund } from "./invoices.ts"
import { notify, topics } from "./notify.ts"
import { buildOperation, dropStaleOperations } from "./pay.ts"
import { starterState } from "./starter.ts"

type Condition = Extract<SendPreparedAnswer, { kind: "condition" }>
const condition = (id: ConditionId, values: Record<string, string | number> = {}): Condition => ({
  kind: "condition",
  id,
  values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)])),
})

/** Addresses nothing can come back from: zero, the dollar token itself, the EntryPoint and every Uchi contract. */
const STUCK = new Set(
  [
    zeroAddress,
    AEVUM_CONTRACTS.tusd8,
    AEVUM_CONTRACTS.entryPoint,
    ...Object.values(UCHI_CONTRACTS).map((c) => c.address),
  ].map((a) => a.toLowerCase()),
)

/** Prepare a send: the graph's checks on fresh facts, then the operation stored unsigned for Face ID. */
export async function prepareSend(
  db: Db,
  viewer: Viewer,
  ask: { to: string; amount: bigint; invoiceId?: string | undefined },
): Promise<SendPreparedAnswer> {
  await dropStaleOperations(db, viewer.accountId)
  // Give it back (S06b C12): the paid invoice fixes where it goes and how much, and names the send
  if (ask.invoiceId) {
    const back = await refundTarget(db, viewer, ask.invoiceId)
    if (!back) return condition("another-tab")
    ask = { to: back.to, amount: back.amount, invoiceId: ask.invoiceId }
  }
  const keys = await passkeysOf(db, viewer.accountId)
  const key = keys[0]
  if (!key) return condition("session-expired")
  const to = getAddress(ask.to)
  const since = new Date(new Date().setUTCHours(0, 0, 0, 0))
  const [live, sponsoredMine, sponsoredAll, starter, balance, deposit] = await Promise.all([
    db
      .select({ purpose: userOp.purpose, paymentId: userOp.paymentId })
      .from(userOp)
      .where(
        and(
          eq(userOp.accountId, viewer.accountId),
          inArray(userOp.status, ["prepared", "sending"]),
        ),
      ),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(userOp)
      .where(
        and(
          eq(userOp.accountId, viewer.accountId),
          inArray(userOp.status, ["sending", "included", "failed"]),
          gt(userOp.createdAt, since),
        ),
      ),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(userOp)
      .where(
        and(inArray(userOp.status, ["sending", "included", "failed"]), gt(userOp.createdAt, since)),
      ),
    starterState(db, viewer.accountId),
    balanceOf(viewer.address),
    paymasterDeposit(),
  ])
  // a payment still waiting for Face ID or being sent: its dollars haven't left the account yet
  const livePayment = live.find((l) => l.paymentId)
  const [paying] = livePayment?.paymentId
    ? await db
        .select({ id: payment.id, last4: payment.numberLast4 })
        .from(payment)
        .where(eq(payment.id, livePayment.paymentId))
    : []
  const verdict = can({
    action: "send_out",
    facts: {
      balance,
      usd: ask.amount,
      toSelf: to.toLowerCase() === viewer.address.toLowerCase(),
      toStuck: STUCK.has(to.toLowerCase()),
      paymentLive: paying ? { id: paying.id, last4: paying.last4 } : null,
      liveOperation: live.length > 0,
      chainStopped: !!(await aevumStoppedSince()),
      starter: starter === "none" ? "none" : starter,
      sponsoredToday: sponsoredMine[0]?.n ?? 0,
      sponsoredTodayAll: sponsoredAll[0]?.n ?? 0,
      maxSponsoredPerAccount: SPONSORED_OPS_PER_ACCOUNT_PER_DAY,
      maxSponsoredAll: SPONSORED_OPS_PER_DAY,
      sponsorLow: deposit < ALARM_FLOORS.paymasterDepositWei,
    },
  })
  if (!verdict.ok) return condition(verdict.id, verdict.values)

  // an account that has only received (starter dollars, a transfer) is made in this same operation, as Pay does
  const deployed = await hasCode(viewer.address)
  const { op, hash } = await buildOperation(
    viewer.address,
    { qx: key.qx as Hex, qy: key.qy as Hex },
    [{ to: addresses.tusd8, abi: erc20Abi, functionName: "transfer", args: [to, ask.amount] }],
    deployed ? null : { qx: key.qx as Hex, qy: key.qy as Hex, salt: BigInt(key.factorySalt) },
  )
  try {
    await db.insert(userOp).values({
      hash,
      accountId: viewer.accountId,
      purpose: "send",
      sendTo: to,
      amount: ask.amount,
      ...(ask.invoiceId ? { subject: `invoice:${ask.invoiceId}` } : {}),
      op,
    })
  } catch (e) {
    const code = String(
      (e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code,
    )
    if (code === "23505") return condition("another-tab")
    throw e
  }
  return {
    kind: "ready",
    userOpHash: hash,
    challenge: challengeFromHash(hash),
    credentialIds: keys.map((k) => k.credentialId),
    rpId: env.rpId(),
    expiresAt: new Date(Date.now() + PASSKEY_TIMEOUT_MS).toISOString(),
  }
}

export type SendSubmitResult =
  | { kind: "sent"; send: SendView }
  | { kind: "refused"; reason: "signature" | "not-prepared" | "bundler" }

/** The signed send: checked off chain, sent, and followed for up to 20 s (the sweep follows the rest). */
export async function submitSend(
  db: Db,
  viewer: Viewer,
  hash: Hex,
  assertion: z.infer<typeof AssertionJSON>,
): Promise<SendSubmitResult> {
  const row = await mine(db, viewer, hash)
  if (!row) return { kind: "refused", reason: "not-prepared" }
  if (row.status !== "prepared") {
    return row.status === "abandoned"
      ? { kind: "refused", reason: "not-prepared" }
      : { kind: "sent", send: sendView(row) }
  }
  const keys = await passkeysOf(db, viewer.accountId)
  const key = keys.find((k) => k.credentialId === assertion.id)
  if (!key) return { kind: "refused", reason: "signature" }
  const a = fromBrowserAssertion(assertion.response)
  const pub = { qx: key.qx as Hex, qy: key.qy as Hex }
  if (!verifyPasskeySignature(pub, hash, a, { origin: env.appOrigin() })) {
    return { kind: "refused", reason: "signature" }
  }
  const op = { ...(row.op as RpcUserOp), signature: encodePasskeySignature(pub, a) }
  const [claimed] = await db
    .update(userOp)
    .set({
      status: "sending",
      signature: op.signature,
      submittedBlock: await headBlock(),
      sentAt: new Date(),
    })
    .where(and(eq(userOp.hash, hash), eq(userOp.status, "prepared")))
    .returning()
  if (!claimed) return { kind: "sent", send: sendView((await mine(db, viewer, hash)) ?? row) }
  try {
    await bundler<Hex>("eth_sendUserOperation", [op, addresses.entryPoint])
  } catch (e) {
    if (e instanceof BundlerError) {
      await settleSend(db, hash, { success: false, txHash: "" })
      console.error(`bundler refused send ${hash}: ${e.message}`)
      return { kind: "refused", reason: "bundler" }
    }
    // a network failure: the sweep follows the operation
  }
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const r = await getUserOpReceipt(hash).catch(() => null)
    if (r) {
      await settleSend(db, hash, { success: r.success, txHash: r.receipt.transactionHash })
      break
    }
    await new Promise((res) => setTimeout(res, 1_000))
  }
  return { kind: "sent", send: sendView((await mine(db, viewer, hash)) ?? claimed) }
}

/** Face ID was closed: the waiting send is dropped. */
export async function cancelSend(db: Db, viewer: Viewer, hash: Hex): Promise<boolean> {
  const dropped = await db
    .update(userOp)
    .set({ status: "abandoned", endedAt: new Date() })
    .where(
      and(
        eq(userOp.hash, hash),
        eq(userOp.accountId, viewer.accountId),
        eq(userOp.purpose, "send"),
        eq(userOp.status, "prepared"),
      ),
    )
    .returning({ hash: userOp.hash })
  return dropped.length > 0
}

/** A send's outcome, from the bundler's receipt (here or in the sweep); the account's pages hear it. */
export async function settleSend(
  db: Db,
  hash: string,
  outcome: { success: boolean; txHash: string },
): Promise<void> {
  const [row] = await db
    .update(userOp)
    .set({
      status: outcome.success ? "included" : "failed",
      success: outcome.success,
      txHash: outcome.txHash || null,
      endedAt: new Date(),
    })
    .where(and(eq(userOp.hash, hash), eq(userOp.purpose, "send"), eq(userOp.status, "sending")))
    .returning({
      accountId: userOp.accountId,
      subject: userOp.subject,
      sendTo: userOp.sendTo,
      amount: userOp.amount,
    })
  if (!row) return
  // a send that gives a paid invoice back marks it Refunded, only when it went to its payer for its amount
  if (outcome.success && row.subject)
    await settleInvoiceRefund(db, { ...row, tx: outcome.txHash }).catch((e) =>
      console.error("invoice refund", e),
    )
  await notify(db, topics.account(row.accountId)).catch(() => undefined)
}

/** One send of the viewer's, as the sheet follows it. */
export async function sendOf(db: Db, viewer: Viewer, hash: Hex): Promise<SendView | null> {
  const row = await mine(db, viewer, hash)
  return row ? sendView(row) : null
}

async function mine(db: Db, viewer: Viewer, hash: Hex) {
  const [row] = await db
    .select()
    .from(userOp)
    .where(
      and(
        eq(userOp.hash, hash),
        eq(userOp.accountId, viewer.accountId),
        eq(userOp.purpose, "send"),
      ),
    )
  return row ?? null
}

export function sendView(row: typeof userOp.$inferSelect): SendView {
  const status =
    row.status === "prepared"
      ? "signing"
      : row.status === "sending"
        ? "sending"
        : row.status === "included" && row.success
          ? "sent"
          : "failed"
  return {
    hash: row.hash,
    status,
    to: row.sendTo ?? "",
    amount: (row.amount ?? 0n).toString(),
    tx: row.txHash,
    createdAt: row.createdAt.toISOString(),
  }
}

/**
 * The viewer's sends that left or are leaving (the newest 20, like Activity's payments), so a send has a record in
 * Uchi and not only on the explorer. One that never got Face ID isn't a send.
 */
export async function sendsOf(db: Db, viewer: Viewer): Promise<SendView[]> {
  const rows = await db
    .select()
    .from(userOp)
    .where(
      and(
        eq(userOp.accountId, viewer.accountId),
        eq(userOp.purpose, "send"),
        inArray(userOp.status, ["sending", "included", "failed"]),
      ),
    )
    .orderBy(desc(userOp.createdAt))
    .limit(20)
  return rows.map(sendView)
}
