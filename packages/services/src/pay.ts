/**
 * Paying from a passkey account (acceptance/S02.md D-S02-6). Prepare builds and sponsors the operation on the
 * server and stores it unsigned; the browser signs its hash with Face ID; submit accepts only that stored operation
 * plus the assertion, checks the signature off chain, and sends it to the bundler. The payment is Held only once
 * the operation's event says success and the escrow holds the order on its terms.
 */
import type { AssertionJSON, Prepared } from "@uchi/api"
import {
  addresses,
  batchCallData,
  billEscrowAbi,
  billPaymasterAbi,
  type Call,
  challengeFromHash,
  createAccountData,
  encodePasskeySignature,
  fromBrowserAssertion,
  hexInt,
  packUserOp,
  paymasterData,
  type RpcUserOp,
  stubPasskeySignature,
  userOpHash,
  verifyPasskeySignature,
  withMargin,
} from "@uchi/chain"
import {
  ALARM_FLOORS,
  ALL_TEST_NUMBERS,
  BILL_LIMITS,
  PASSKEY_TIMEOUT_MS,
  SPONSORED_OPS_PER_ACCOUNT_PER_DAY,
  SPONSORED_OPS_PER_DAY,
  SPONSORSHIP_TTL_MS,
} from "@uchi/config"
import { can } from "@uchi/core"
import { account, type Db, payLink, payment, quote, testFixture, userOp } from "@uchi/db"
import { and, desc, eq, gt, inArray, lt, sql } from "drizzle-orm"
import { erc20Abi, type Hex } from "viem"
import { sign } from "viem/accounts"
import type { z } from "zod"
import { passkeysOf, type Viewer } from "./auth.ts"
import type { BillProblem } from "./bills.ts"
import {
  AevumStopped,
  accountNonce,
  aevumStoppedSince,
  BundlerError,
  balanceOf,
  bundler,
  getUserOpReceipt,
  hasCode,
  headBlock,
  heldOf,
  paymasterDeposit,
  publicClient,
  readOrders,
} from "./chain.ts"
import { newId } from "./crypto.ts"
import { env } from "./env.ts"
import { enqueue, QUEUES } from "./jobs.ts"
import { payingPaused } from "./ops.ts"
import { applyChain, movePayment } from "./payments.ts"
import { type LinkTerms, signQuote, storedOrder } from "./quotes.ts"
import { starterState } from "./starter.ts"

/** Margins that held on QDay's bundler in S01's walk: pre-verification +10%, verification +25%, call +20%. */
const PAYMASTER_VERIFICATION_MIN = 150_000n
/**
 * The call gas the estimate runs with: QDay's bundler simulates the call inside it, so it must fit the costliest
 * operation. An invoice paid with Face ID checks the issuer's passkey (P-256 in Solidity) inside the call: about
 * 540,000 gas measured on Aevum (10 Dec), which ran out of gas under the old 500,000 and reverted empty. The operation
 * then carries the estimate plus 20%, not this.
 */
const ESTIMATE_CALL_GAS = 1_500_000n

const OPEN_PAYMENT = [
  "signing",
  "held",
  "sent",
  "taking_longer",
  "unresolved",
  "refunding",
] as const

type Key = { qx: Hex; qy: Hex }

/** Builds, estimates and sponsors an operation; returns it unsigned with the hash the passkey will sign. */
export async function buildOperation(
  sender: Hex,
  key: Key,
  calls: readonly Call[],
  deploy: { qx: Hex; qy: Hex; salt: bigint } | null,
): Promise<{ op: RpcUserOp; hash: Hex }> {
  // the backstop for every operation: while Aevum makes no blocks, one signed now could only wait and block the account
  const stopped = await aevumStoppedSince()
  if (stopped) throw new AevumStopped(stopped)
  const client = publicClient()
  const [nonce, block, tipHex] = await Promise.all([
    accountNonce(sender),
    client.getBlock({ blockTag: "latest" }),
    bundler<Hex>("rundler_maxPriorityFeePerGas", []),
  ])
  const tip = withMargin(BigInt(tipHex), 10n)
  const maxFee = 2n * (block.baseFeePerGas ?? 0n) + tip
  // Aevum's public RPC can hand back a block minutes old (10 Dec: a Send prepared on one ~10 min stale came out with
  // 24 s left, and the bundler, which judges by the clock, refused it as expired): count from the later of the two
  const nowS = Math.max(Number(block.timestamp), Math.floor(Date.now() / 1000))
  const validUntil = nowS + SPONSORSHIP_TTL_MS / 1000
  const op: RpcUserOp = {
    sender,
    nonce: hexInt(nonce),
    ...(deploy ? createAccountData(deploy.qx, deploy.qy, deploy.salt) : {}),
    callData: batchCallData(calls),
    callGasLimit: hexInt(ESTIMATE_CALL_GAS),
    verificationGasLimit: hexInt(1_500_000),
    preVerificationGas: hexInt(100_000),
    maxFeePerGas: hexInt(maxFee),
    maxPriorityFeePerGas: hexInt(tip),
    paymaster: addresses.paymaster,
    paymasterVerificationGasLimit: hexInt(PAYMASTER_VERIFICATION_MIN),
    paymasterPostOpGasLimit: "0x0",
    paymasterData: "0x",
    signature: "0x",
  }
  const sponsor = async () => {
    const hash = await client.readContract({
      address: addresses.paymaster,
      abi: billPaymasterAbi,
      functionName: "sponsorHash",
      args: [packUserOp({ ...op, paymasterData: "0x" }), 0, validUntil],
    })
    const sig = await sign({
      hash: hash as Hex,
      privateKey: env.key("PAYMASTER_SIGNER"),
      to: "hex",
    })
    op.paymasterData = paymasterData(0, validUntil, sig)
  }
  // estimate with real-format signatures: a junk passkey signature costs a full P-256 check, like the real one
  await sponsor()
  op.signature = stubPasskeySignature(key, env.rpId(), env.appOrigin())
  const est = await bundler<{
    preVerificationGas: Hex
    verificationGasLimit: Hex
    callGasLimit: Hex
    paymasterVerificationGasLimit?: Hex
  }>("eth_estimateUserOperationGas", [op, addresses.entryPoint])
  op.preVerificationGas = hexInt(withMargin(BigInt(est.preVerificationGas), 10n))
  op.verificationGasLimit = hexInt(withMargin(BigInt(est.verificationGasLimit), 25n))
  op.callGasLimit = hexInt(withMargin(BigInt(est.callGasLimit), 20n))
  const pmv = est.paymasterVerificationGasLimit
    ? withMargin(BigInt(est.paymasterVerificationGasLimit), 25n)
    : 0n
  op.paymasterVerificationGasLimit = hexInt(
    pmv > PAYMASTER_VERIFICATION_MIN ? pmv : PAYMASTER_VERIFICATION_MIN,
  )
  // the paymaster signs the final gas; the passkey signs last, in the browser
  await sponsor()
  op.signature = "0x"
  return { op, hash: userOpHash(op) }
}

const utcMidnight = (now: number) => {
  const d = new Date(now)
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
}

/** Prepared operations nobody signed within the passkey timeout are dropped, and their payments end Not funded. */
export async function dropStaleOperations(db: Db, accountId?: string): Promise<void> {
  const cutoff = new Date(Date.now() - PASSKEY_TIMEOUT_MS)
  const stale = await db
    .select({ hash: userOp.hash, paymentId: userOp.paymentId })
    .from(userOp)
    .where(
      and(
        eq(userOp.status, "prepared"),
        lt(userOp.createdAt, cutoff),
        ...(accountId ? [eq(userOp.accountId, accountId)] : []),
      ),
    )
  for (const s of stale) await abandon(db, s.hash, s.paymentId)
}

async function abandon(db: Db, hash: string, paymentId: string | null) {
  await db.transaction(async (tx) => {
    const [op] = await tx
      .update(userOp)
      .set({ status: "abandoned", endedAt: new Date() })
      .where(and(eq(userOp.hash, hash), eq(userOp.status, "prepared")))
      .returning({ hash: userOp.hash, purpose: userOp.purpose })
    if (op?.purpose === "fund" && paymentId) {
      await movePayment(tx, paymentId, "not_funded", { endedAt: new Date() })
      await freeLink(tx, paymentId)
    }
  })
}

/**
 * A pay link's attempt whose operation can never take money (Face ID closed or timed out, the bundler refused it
 * before the nonce moved, or it reverted): the lease and the payment let go of the link, so it is open again for
 * anyone, this payer too, instead of reading "someone is paying" until the quote runs out. The attempt number stays:
 * nothing reached the escrow under it.
 */
async function freeLink(tx: Tx, paymentId: string) {
  await tx
    .update(payLink)
    .set({ leaseHolder: null, leaseUntil: null, paymentId: null })
    .where(eq(payLink.paymentId, paymentId))
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]
type Condition = Extract<Prepared, { kind: "condition" }>
const condition = (
  id: Condition["id"],
  values: Record<string, string | number> = {},
): Condition => ({
  kind: "condition",
  id,
  values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)])),
})

/** Prepare: check everything, sign the quote, build and sponsor the operation, store it unsigned. */
export async function prepare(
  db: Db,
  viewer: Viewer,
  previewId: string,
  now = Date.now(),
  link?: LinkTerms & { id: string; attempt: number },
): Promise<Prepared | { kind: "invalid"; field: string } | { kind: "missing" }> {
  await dropStaleOperations(db, viewer.accountId)
  const keys = await passkeysOf(db, viewer.accountId)
  const key = keys[0]
  if (!key) return { kind: "missing" }
  const since = utcMidnight(now)
  const [live, sponsoredMine, sponsoredAll, starter, balance, held, paused] = await Promise.all([
    db
      .select({ hash: userOp.hash })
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
    heldOf(viewer.address),
    payingPaused(db).then((s) => s.paused),
  ])
  const sponsorLow = (await paymasterDeposit()) < ALARM_FLOORS.paymasterDepositWei

  const signed = await signQuote(
    db,
    previewId,
    {
      id: viewer.accountId,
      address: viewer.address,
      recipientSalt: viewer.recipientSalt,
    },
    now,
    link,
  )
  if (signed.kind === "missing") return { kind: "missing" }
  if (signed.kind === "price-moved") return signed
  if (signed.kind === "invalid") return { kind: "invalid", field: signed.field }
  if (signed.kind === "condition") return condition(signed.id, signed.values)
  const q = signed.quote
  const ask = q.priced.ask

  const [inFlight] = await db
    .select({ id: payment.id, last4: payment.numberLast4 })
    .from(payment)
    .where(
      and(
        eq(payment.accountId, viewer.accountId),
        eq(payment.serviceId, ask.serviceId),
        eq(payment.number, ask.number),
        inArray(payment.status, [...OPEN_PAYMENT]),
      ),
    )
    .limit(1)
  const verdict = can({
    action: "pay_face_id",
    facts: {
      actor: "member",
      paused,
      quoteExpired: false,
      starter: starter === "none" ? "empty" : starter,
      balance,
      usd: q.order.amount,
      heldNow: held,
      maxHeldUsd: BILL_LIMITS.maxHeldPerAccount,
      inFlight: inFlight ?? null,
      liveOperation: live.length > 0,
      chainStopped: !!(await aevumStoppedSince()),
      sponsoredToday: sponsoredMine[0]?.n ?? 0,
      sponsoredTodayAll: sponsoredAll[0]?.n ?? 0,
      maxSponsoredPerAccount: SPONSORED_OPS_PER_ACCOUNT_PER_DAY,
      maxSponsoredAll: SPONSORED_OPS_PER_DAY,
      sponsorLow,
    },
  })
  if (!verdict.ok) return condition(verdict.id, verdict.values)

  // the account is made in this operation only if it has no code on chain (never assumed from the database)
  const deployed = await hasCode(viewer.address)
  const calls: Call[] = [
    {
      to: addresses.tusd8,
      abi: erc20Abi,
      functionName: "approve",
      args: [addresses.billEscrow, q.order.amount],
    },
    {
      to: addresses.billEscrow,
      abi: billEscrowAbi,
      functionName: "fundBySender",
      args: [q.order, q.quoteSig],
    },
  ]
  const { op, hash } = await buildOperation(
    viewer.address,
    { qx: key.qx as Hex, qy: key.qy as Hex },
    calls,
    deployed ? null : { qx: key.qx as Hex, qy: key.qy as Hex, salt: BigInt(key.factorySalt) },
  )

  const paymentId = newId("p")
  try {
    await db.transaction(async (tx) => {
      await tx.insert(payment).values({
        id: paymentId,
        accountId: viewer.accountId,
        quoteId: q.row.id,
        orderId: q.orderId,
        kind: ask.kind,
        serviceId: ask.serviceId,
        number: ask.number,
        numberLast4: ask.number.slice(-4),
        verifiedName: q.priced.verifiedName,
        kobo: q.priced.bill.kobo,
        usd: q.order.amount,
        receiptSlug: newId("r").slice(2),
        ...(link ? { linkId: link.id, linkAttempt: link.attempt } : {}),
      })
      await tx.insert(userOp).values({
        hash,
        accountId: viewer.accountId,
        paymentId,
        op,
      })
      // a test meter is free for the next visitor once it has been paid
      await tx
        .update(testFixture)
        .set({ lastPaidAt: new Date(), reservedUntil: null })
        .where(and(eq(testFixture.serviceId, ask.serviceId), eq(testFixture.number, ask.number)))
      // the phone VTpass texts is prefilled next time (never a test line)
      if (ask.phone && !ALL_TEST_NUMBERS.includes(ask.number)) {
        await tx
          .update(account)
          .set({ contactPhone: ask.phone })
          .where(eq(account.id, viewer.accountId))
      }
    })
  } catch (e) {
    // the partial unique index: another tab prepared first
    if (
      String((e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code) ===
      "23505"
    ) {
      return condition("another-tab")
    }
    throw e
  }
  return {
    kind: "ready",
    paymentId,
    userOpHash: hash,
    challenge: challengeFromHash(hash),
    credentialIds: keys.map((k) => k.credentialId),
    rpId: env.rpId(),
    expiresAt: new Date(q.order.payBy * 1000).toISOString(),
  }
}

export type SubmitResult =
  | { kind: "sent"; paymentId: string }
  | { kind: "condition"; id: Condition["id"]; values: Record<string, string> }
  | { kind: "refused"; reason: "signature" | "not-prepared" | "bundler" }

/** The quote must still be good this long after submit, for the operation to be mined in time. */
const SUBMIT_MARGIN_S = 5

/** Submit: the stored operation plus the passkey's assertion; checked off chain, then sent to the bundler. */
export async function submit(
  db: Db,
  viewer: Viewer,
  paymentId: string,
  assertion: z.infer<typeof AssertionJSON>,
): Promise<SubmitResult> {
  const [found] = await db
    .select({ op: userOp, q: quote })
    .from(userOp)
    .innerJoin(payment, eq(payment.id, userOp.paymentId))
    .innerJoin(quote, eq(quote.id, payment.quoteId))
    .where(and(eq(userOp.paymentId, paymentId), eq(userOp.accountId, viewer.accountId)))
    // paying and taking it back are two operations on one payment: the newest is the one being signed
    .orderBy(desc(userOp.createdAt))
    .limit(1)
  const order = found ? storedOrder(found.q) : null
  if (!found || !order) return { kind: "refused", reason: "not-prepared" }
  const row = { op: found.op, payBy: order.payBy }
  if (row.op.status !== "prepared") {
    // a second press, or a retry after a lost answer: the first one counts
    return row.op.status === "sending" || row.op.status === "included"
      ? { kind: "sent", paymentId }
      : { kind: "refused", reason: "not-prepared" }
  }
  const keys = await passkeysOf(db, viewer.accountId)
  const key = keys.find((k) => k.credentialId === assertion.id)
  if (!key) return { kind: "refused", reason: "signature" }
  const a = fromBrowserAssertion(assertion.response)
  const hash = row.op.hash as Hex
  const pub = { qx: key.qx as Hex, qy: key.qy as Hex }
  if (!verifyPasskeySignature(pub, hash, a, { origin: env.appOrigin() })) {
    return { kind: "refused", reason: "signature" }
  }
  if (row.op.purpose === "fund" && Date.now() / 1000 > row.payBy - SUBMIT_MARGIN_S) {
    await abandon(db, hash, paymentId)
    return { kind: "condition", id: "quote-expired", values: {} }
  }
  // paused between the press and the passkey (S07): nothing is sent
  if (row.op.purpose === "fund" && (await payingPaused(db)).paused) {
    await abandon(db, hash, paymentId)
    return { kind: "condition", id: "paused", values: {} }
  }
  const op = { ...(row.op.op as RpcUserOp), signature: encodePasskeySignature(pub, a) }
  const block = await headBlock()
  const [claimed] = await db
    .update(userOp)
    .set({ status: "sending", signature: op.signature, submittedBlock: block, sentAt: new Date() })
    .where(and(eq(userOp.hash, hash), eq(userOp.status, "prepared")))
    .returning({ hash: userOp.hash })
  if (!claimed) return { kind: "sent", paymentId }

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await bundler<Hex>("eth_sendUserOperation", [op, addresses.entryPoint])
      break
    } catch (e) {
      if (e instanceof BundlerError) {
        // a refusal is final only if the account's nonce didn't move (it wasn't included some other way)
        const nonce = await accountNonce(viewer.address)
        if (nonce === BigInt(op.nonce)) {
          await db.transaction(async (tx) => {
            await tx
              .update(userOp)
              .set({ status: "failed", error: e.message.slice(0, 500), endedAt: new Date() })
              .where(eq(userOp.hash, hash))
            if (row.op.purpose === "fund") {
              await movePayment(tx, paymentId, "not_funded", { endedAt: new Date() })
              await freeLink(tx, paymentId)
            }
          })
          console.error(`bundler refused ${hash}: ${e.message}`)
          return { kind: "refused", reason: "bundler" }
        }
        break
      }
      // a network failure or timeout: the same bytes again; after three, the sweep follows the operation
      if (attempt === 3) break
    }
  }
  // the fast path: watch for the receipt for a few seconds; the sweep and the indexer cover the rest
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    const r = await getUserOpReceipt(hash).catch(() => null)
    if (r) {
      await settleUserOp(db, hash, { success: r.success, txHash: r.receipt.transactionHash })
      break
    }
    await new Promise((res) => setTimeout(res, 1_000))
  }
  return { kind: "sent", paymentId }
}

/** The person closed Face ID: the prepared operation is dropped and the review can ask again. */
export async function cancel(db: Db, viewer: Viewer, paymentId: string): Promise<boolean> {
  const [row] = await db
    .select({ hash: userOp.hash, status: userOp.status })
    .from(userOp)
    // a payment can have two operations (paying, then taking it back): cancel the one still waiting for Face ID
    .where(
      and(
        eq(userOp.paymentId, paymentId),
        eq(userOp.accountId, viewer.accountId),
        eq(userOp.status, "prepared"),
      ),
    )
  if (row?.status !== "prepared") return false
  await abandon(db, row.hash, paymentId)
  return true
}

/**
 * The operation's outcome (from the bundler's receipt, the indexer's `UserOperationEvent`, or the sweep). Held only
 * if it succeeded and the escrow holds the order for this payer and amount.
 */
export async function settleUserOp(
  db: Db,
  hash: string,
  outcome: { success: boolean; txHash: string },
): Promise<void> {
  const [row] = await db
    .select({ op: userOp, p: payment, address: account.address })
    .from(userOp)
    .innerJoin(payment, eq(payment.id, userOp.paymentId))
    .innerJoin(account, eq(account.id, userOp.accountId))
    .where(eq(userOp.hash, hash))
  if (!row || row.op.status === "included" || row.op.status === "failed") return
  if (row.op.purpose === "reclaim") {
    await db
      .update(userOp)
      .set({
        status: outcome.success ? "included" : "failed",
        success: outcome.success,
        txHash: outcome.txHash,
        endedAt: new Date(),
      })
      .where(eq(userOp.hash, hash))
    if (outcome.success) {
      const [order] = await readOrders([row.p.orderId as Hex])
      if (order && order.status !== row.p.chain) {
        await db.transaction((tx) =>
          applyChain(tx, row.p.id, order.status, {
            ...(order.status === "reclaimed" ? { reclaimTx: outcome.txHash } : {}),
            endedAt: new Date(),
          }),
        )
        await enqueue(QUEUES.lateCheck, { paymentId: row.p.id }, { singletonKey: row.p.id })
      }
    }
    return
  }
  if (outcome.success) {
    const [order] = await readOrders([row.p.orderId as Hex])
    const good =
      order &&
      order.status !== "none" &&
      order.amount === row.p.usd &&
      order.payer.toLowerCase() === row.address.toLowerCase()
    if (!good) {
      console.error(`operation ${hash} succeeded but order ${row.p.orderId} isn't held as quoted`)
      return
    }
    await db.transaction(async (tx) => {
      await tx
        .update(userOp)
        .set({ status: "included", success: true, txHash: outcome.txHash, endedAt: new Date() })
        .where(eq(userOp.hash, hash))
      await applyChain(tx, row.p.id, order.status, {
        fundTx: outcome.txHash,
        heldAt: new Date(),
        deliverBy: new Date(order.deliverBy * 1000),
      })
    })
    await enqueue(QUEUES.fulfil, { paymentId: row.p.id }, { singletonKey: row.p.id })
    return
  }
  await db.transaction(async (tx) => {
    await tx
      .update(userOp)
      .set({ status: "failed", success: false, txHash: outcome.txHash, endedAt: new Date() })
      .where(eq(userOp.hash, hash))
    await movePayment(tx, row.p.id, "not_funded", { endedAt: new Date() })
    await freeLink(tx, row.p.id)
  })
}

export type { BillProblem }

/**
 * Take it back (acceptance/S02.md D-S02-16): after the deadline, the payer's own account asks the escrow for its money
 * with `refundExpired`, sponsored like any payment, signed with Face ID.
 */
export async function prepareReclaim(
  db: Db,
  viewer: Viewer,
  paymentId: string,
): Promise<Prepared | { kind: "missing" }> {
  await dropStaleOperations(db, viewer.accountId)
  const [p] = await db
    .select()
    .from(payment)
    .where(and(eq(payment.id, paymentId), eq(payment.accountId, viewer.accountId)))
  const keys = await passkeysOf(db, viewer.accountId)
  const key = keys[0]
  if (!p || !key) return { kind: "missing" }
  const [order] = await readOrders([p.orderId as Hex])
  const verdict = can({
    action: "reclaim",
    facts: {
      chainHeld: order?.status === "held",
      now: Date.now(),
      deliverBy: (order?.deliverBy ?? 0) * 1000,
    },
  })
  if (!verdict.ok) return condition(verdict.id, verdict.values)
  const { op, hash } = await buildOperation(
    viewer.address,
    { qx: key.qx as Hex, qy: key.qy as Hex },
    [
      {
        to: addresses.billEscrow,
        abi: billEscrowAbi,
        functionName: "refundExpired",
        args: [p.orderId as Hex],
      },
    ],
    null,
  )
  try {
    await db
      .insert(userOp)
      .values({ hash, accountId: viewer.accountId, paymentId, op, purpose: "reclaim" })
  } catch (e) {
    if (
      String((e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code) ===
      "23505"
    ) {
      return condition("another-tab")
    }
    throw e
  }
  return {
    kind: "ready",
    paymentId,
    userOpHash: hash,
    challenge: challengeFromHash(hash),
    credentialIds: keys.map((k) => k.credentialId),
    rpId: env.rpId(),
    expiresAt: new Date(Date.now() + PASSKEY_TIMEOUT_MS).toISOString(),
  }
}
