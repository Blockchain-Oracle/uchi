/**
 * Buying the bill for a held payment (acceptance/S02.md D-S02-10, D-S02-11, D-S02-22), never twice. Each run reads
 * the order on chain first, then does one step the core rules decide: send the attempt, ask about it again, start
 * a fresh attempt after confirmed non-execution, release on a matching delivery, refund on a definite failure, or
 * leave it for the deadline. Returns when to run again, if ever.
 */

import { randomBytes } from "node:crypto"
import type { BillAsk } from "@uchi/api"
import { addresses, billEscrowAbi, proofHash, REFUND_REASON, type RefundReason } from "@uchi/chain"
import {
  LATE_CHECK_EVERY_MS,
  LATE_CHECK_FOR_MS,
  TAKING_LONGER_AFTER_MS,
  VTPASS_REQUEST_ID_MARKER,
  VTPASS_REQUEST_ID_RANDOM_LENGTH,
} from "@uchi/config"
import {
  type Delivery,
  decideAfterPay,
  decideAfterRequery,
  decideOnPickup,
  type Expected,
  mayVend,
  nextSlotFor,
  type ProviderOutcome,
  type Step,
  vtpassRequestId,
} from "@uchi/core"
import { attempt, type Db, payment, quote, vendSlot } from "@uchi/db"
import {
  type Answer,
  atFindStatus,
  atSendOutcome,
  atStatusOutcome,
  chargedNumber,
  outcomeOf,
  payBody,
  paybetaPurchaseOutcome,
  paybetaQueryOutcome,
} from "@uchi/providers"
import { and, desc, eq, sql } from "drizzle-orm"
import type { Hex } from "viem"
import { africasTalking } from "./abroad.ts"
import { raiseAlarm } from "./alarms.ts"
import { type Bill, isProblem, resolveBill } from "./bills.ts"
import { readOrders } from "./chain.ts"
import { openJson, random32, sealJson } from "./crypto.ts"
import { LaneBusy, Refused, send } from "./lanes.ts"
import { checkNumber } from "./name-check.ts"
import { isPaybetaBody, paybeta, paybetaAttemptBody, viaFor } from "./paybeta.ts"
import { applyChain, movePayment, type PaymentRow } from "./payments.ts"
import { vtpass } from "./vtpass.ts"

/** Whose system an attempt was sent to, by its own saved body (Paybeta's says so; Africa's Talking's has a ref). */
const providerOf = (a: AttemptRow): "Paybeta" | "Africa's Talking" | "VTpass" =>
  isPaybetaBody(a.body) ? "Paybeta" : a.providerRef ? "Africa's Talking" : "VTpass"

export type Next = { afterMs: number } | null

const randomId = () => {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"
  return [...randomBytes(VTPASS_REQUEST_ID_RANDOM_LENGTH)]
    .map((b) => alphabet[b % alphabet.length])
    .join("")
}

type AttemptRow = typeof attempt.$inferSelect

async function saveAnswer(
  db: Db,
  a: AttemptRow,
  kind: "pay" | "requery",
  answer: Answer,
  outcome: ProviderOutcome,
  /** Africa's Talking's id for a send it accepted. */
  providerRef?: string | null,
) {
  const answers = a.answersEnc ? openJson<unknown[]>(a.answersEnc) : []
  answers.push({
    kind,
    at: new Date().toISOString(),
    status: answer?.status ?? null,
    body: answer?.body ?? null,
  })
  await db
    .update(attempt)
    .set({
      state: "answered",
      answeredAt: new Date(),
      answersEnc: sealJson(answers),
      lastOutcome: outcome.kind,
      requeries: kind === "requery" ? a.requeries + 1 : a.requeries,
      ...(kind === "pay" && a.dispatchedAt && a.payAnswerMs === null
        ? { payAnswerMs: Date.now() - a.dispatchedAt.getTime() }
        : {}),
      nextCheckAt: null,
      ...(providerRef ? { providerRef } : {}),
      // refused before it was processed (019, or 085 for an id whose Lagos date has passed): a requery's 015 then
      // proves nothing was bought under it
      ...(kind === "pay" && (outcome.kind === "duplicate" || outcome.kind === "id_refused")
        ? { refusedAsDuplicate: true }
        : {}),
    })
    .where(eq(attempt.id, a.id))
}

/** The one secret a proof commits to: the token, the PIN, the voucher, or the cards. */
function mainSecret(d: Delivery): string {
  const s = d.secrets
  return (
    s.token ??
    s.pin ??
    s.voucher ??
    (s.cards ? s.cards.map((c) => `${c.serial}:${c.pin}`).join(",") : "")
  )
}

export async function fulfil(db: Db, paymentId: string, now = Date.now()): Promise<Next> {
  const [row] = await db
    .select({ p: payment, q: quote })
    .from(payment)
    .innerJoin(quote, eq(quote.id, payment.quoteId))
    .where(eq(payment.id, paymentId))
  if (!row) return null
  const p = row.p
  const [order] = await readOrders([p.orderId as Hex])
  if (!order) return null
  if (order.status !== "held") {
    if (order.status !== p.chain) await db.transaction((tx) => applyChain(tx, p.id, order.status))
    return null
  }
  const deliverBy = order.deliverBy * 1000

  if (p.status === "delivered") return release(db, p)
  if (p.status === "refunding")
    return refund(db, p, (p.refundReason as RefundReason | null) ?? "Other")
  if (!["held", "sent", "taking_longer"].includes(p.status)) return null

  const bill = await resolveBill(db, row.q.ask as BillAsk)
  if (isProblem(bill)) return startRefund(db, p, "PriceChanged")
  const [live] = await db
    .select()
    .from(attempt)
    .where(and(eq(attempt.paymentId, p.id), eq(attempt.live, true)))
  let a: AttemptRow | undefined = live
  const clock = (x: AttemptRow) => ({ now, deliverBy, requeries: x.requeries })

  if (!a) {
    if (!mayVend({ now, deliverBy })) return null // the deadline gives it back
    const moved = await termsMoved(db, bill, row.q.verifiedName, p.kobo)
    if (moved) return startRefund(db, p, moved)
    const number = chargedNumber(bill.request)
    const [slot] = await db
      .select()
      .from(vendSlot)
      .where(and(eq(vendSlot.serviceId, p.serviceId), eq(vendSlot.number, number)))
    const at = nextSlotFor(slot?.lastSentAt.getTime() ?? null, now)
    if (at > now) return { afterMs: at - now }
    const requestId = vtpassRequestId(new Date(now), VTPASS_REQUEST_ID_MARKER, randomId())
    // Paybeta sells electricity and airtime from 10 Dec (NG_BILLS_VIA); its body carries `via`, so every later step
    // asks the provider this attempt was actually sent to
    const body =
      (viaFor(bill.request) === "paybeta"
        ? await paybetaAttemptBody(db, requestId, bill.request, {
            name: row.q.verifiedName,
            nameCheckId: row.q.nameCheckId,
          })
        : null) ?? payBody(requestId, bill.request)
    const created = await db.transaction(async (tx) => {
      const [made] = await tx
        .insert(attempt)
        .values({ paymentId: p.id, requestId, body })
        .returning()
      if (p.status === "held") await movePayment(tx, p.id, "sent", { sentAt: new Date(now) })
      return made
    })
    a = created
  }
  if (!a) return null
  const viaPaybeta = isPaybetaBody(a.body)
  const expected: Expected = {
    requestId: a.requestId,
    // the catalogue's product names are VTpass's ("Ikeja Electric Payment - IKEDC"); Paybeta names its own
    // ("Ikeja Electricity - IKEDC"), so through Paybeta the id, number, amount and token are what must match
    productName: viaPaybeta ? null : bill.productName,
    number: chargedNumber(bill.request),
    grossKobo: p.kobo,
    quantity: bill.quantity,
    secret: bill.secret,
  }

  // "Taking longer" shows on time, wherever the requery ladder happens to be
  const longerAt =
    p.status === "sent"
      ? (p.sentAt?.getTime() ?? now) + TAKING_LONGER_AFTER_MS
      : Number.POSITIVE_INFINITY
  if (now >= longerAt) await db.transaction((tx) => movePayment(tx, p.id, "taking_longer"))
  const wakeAt = (at: number) => ({
    afterMs: Math.max(0, (longerAt > now ? Math.min(at, longerAt) : at) - now),
  })

  const viaAt = bill.request.kind === "at-airtime"
  let step: Step = decideOnPickup(a.state, clock(a))
  let outcome: ProviderOutcome | null = null
  if (step.do === "dispatch") {
    // its own commit before the call: after a crash from here on, this attempt is only ever asked about again
    await db.transaction(async (tx) => {
      await tx
        .update(attempt)
        .set({ state: "dispatching", dispatchedAt: new Date() })
        .where(and(eq(attempt.id, a.id), eq(attempt.state, "prepared")))
      await tx
        .insert(vendSlot)
        .values({ serviceId: p.serviceId, number: expected.number, lastSentAt: new Date() })
        .onConflictDoUpdate({
          target: [vendSlot.serviceId, vendSlot.number],
          set: { lastSentAt: new Date() },
        })
    })
    if (viaAt) {
      // Africa's Talking: `Sent` is only handed over; the callback or `find` says delivered (Codex #15)
      const answer = await africasTalking().send(a.body as Record<string, unknown>, a.requestId)
      const sent = atSendOutcome(answer)
      outcome = sent.outcome
      await saveAnswer(db, a, "pay", answer, outcome, sent.ref)
    } else if (isPaybetaBody(a.body)) {
      const answer = await paybeta().purchase(a.body.path, a.body.body)
      outcome = paybetaPurchaseOutcome(answer)
      await saveAnswer(db, a, "pay", answer, outcome)
    } else {
      const answer = await vtpass().pay(a.body as Record<string, unknown>)
      outcome = outcomeOf(answer, "pay")
      await saveAnswer(db, a, "pay", answer, outcome)
    }
    step = decideAfterPay(outcome, expected, clock(a))
  } else if (step.do === "requery") {
    const due = a.nextCheckAt ? a.nextCheckAt.getTime() : 0
    // a status callback that has come in is read at once; otherwise wait for the ladder's next step
    const called = viaAt ? (a.callback as { status?: unknown; value?: unknown } | null) : null
    if (!called && due - now > 500) return wakeAt(due)
    let answer: Answer
    if (viaAt) {
      let status = called?.status ?? null
      answer = { status: 200, body: called }
      if (status !== "Success" && status !== "Failed" && a.providerRef) {
        answer = await africasTalking().find(a.providerRef)
        status = atFindStatus(answer) ?? status
      }
      outcome = a.providerRef
        ? atStatusOutcome(status, {
            requestId: a.requestId,
            ref: a.providerRef,
            phone: expected.number,
            value: called?.value,
            expectedKobo: p.kobo,
          })
        : { kind: "no_answer" }
    } else if (viaPaybeta) {
      answer = await paybeta().query(a.requestId)
      outcome = paybetaQueryOutcome(answer)
    } else {
      answer = await vtpass().requery(a.requestId)
      outcome = outcomeOf(answer, "requery")
    }
    await saveAnswer(db, a, "requery", answer, outcome)
    step = decideAfterRequery(
      outcome,
      expected,
      { ...clock(a), requeries: a.requeries + 1 },
      a.refusedAsDuplicate,
    )
  }

  switch (step.do) {
    case "requery": {
      await db
        .update(attempt)
        .set({ nextCheckAt: new Date(now + step.afterMs) })
        .where(eq(attempt.id, a.id))
      return wakeAt(now + step.afterMs)
    }
    case "new_attempt":
      await db.update(attempt).set({ live: false }).where(eq(attempt.id, a.id))
      return { afterMs: step.afterMs }
    case "release": {
      if (outcome?.kind !== "delivered") return null
      const d = outcome.delivery
      const salt = random32()
      const reference = d.reference ?? a.requestId
      const delivered = await db.transaction((tx) =>
        movePayment(tx, p.id, "delivered", {
          deliveredAt: new Date(),
          secretsEnc: sealJson(d.secrets),
          providerReference: d.reference,
          proofHash: proofHash(reference, mainSecret(d), salt),
          proofSalt: salt,
        }),
      )
      return release(db, delivered)
    }
    case "refund":
      return startRefund(db, p, step.reason)
    case "hold_unresolved": {
      const d = outcome?.kind === "delivered" ? outcome.delivery : null
      await db.transaction((tx) =>
        movePayment(tx, p.id, "unresolved", {
          unresolved: step.mismatches,
          ...(d ? { secretsEnc: sealJson(d.secrets), providerReference: d.reference } : {}),
        }),
      )
      await raiseAlarm(
        db,
        "delivery-mismatch",
        `Payment ${p.id}: ${providerOf(a)} said delivered, but ${step.mismatches.join(", ")} didn't match`,
        {
          subject: p.id,
          mismatches: step.mismatches,
        },
      )
      return null
    }
    case "wait_for_deadline":
    case "dispatch":
      return null
  }
}

/**
 * Re-checked just before buying: the holder's name and the plan's price. If either moved since the quote, nothing
 * is bought and the money goes back with the reason.
 */
async function termsMoved(
  db: Db,
  bill: Bill,
  quotedName: string | null,
  quotedKobo: bigint,
): Promise<RefundReason | null> {
  if (bill.kobo !== quotedKobo) return "PriceChanged"
  if (bill.check.kind === "verify" && quotedName) {
    const r = await checkNumber(db, {
      serviceId: bill.request.serviceId,
      number: chargedNumber(bill.request),
      variant: bill.check.type,
    })
    // a check that couldn't run doesn't stop the purchase; a different name does
    if (r.kind === "found" && r.name.trim().toLowerCase() !== quotedName.trim().toLowerCase())
      return "NameChanged"
    if (r.kind === "not_found") return "NameChanged"
  }
  return null
}

async function startRefund(db: Db, p: PaymentRow, reason: RefundReason): Promise<Next> {
  const moved = await db.transaction((tx) =>
    movePayment(tx, p.id, "refunding", { refundReason: reason }),
  )
  return refund(db, moved, reason)
}

/** Sends the release; a release the chain refuses (past the deadline) leaves the deadline's reclaim to the sweep. */
async function release(db: Db, p: PaymentRow): Promise<Next> {
  if (!p.proofHash) return null
  try {
    const sent = await send(
      db,
      "fulfiller",
      {
        to: addresses.billEscrow,
        abi: billEscrowAbi,
        functionName: "release",
        args: [p.orderId as Hex, p.proofHash as Hex],
      },
      { purpose: "release", subject: p.id },
    )
    if (sent.status === "mined") {
      await db.transaction((tx) =>
        applyChain(tx, p.id, "released", { releaseTx: sent.hash, endedAt: new Date() }),
      )
      return null
    }
    throw new Error(`release of ${p.id} failed on chain (${sent.hash})`)
  } catch (e) {
    if (e instanceof Refused) {
      // NotHeld: something else moved it (the sweep reads it); AfterDeliverBy, a pause or the daily cap: the
      // payment stays Delivered with its token, and the deadline gives the money back
      await raiseAlarm(db, "release-refused", `Release of ${p.id} refused: ${e.errorName}`, {
        subject: p.id,
      })
      return null
    }
    if (e instanceof LaneBusy) return { afterMs: 5_000 }
    throw e
  }
}

async function refund(db: Db, p: PaymentRow, reason: RefundReason): Promise<Next> {
  try {
    const sent = await send(
      db,
      "refunder",
      {
        to: addresses.billEscrow,
        abi: billEscrowAbi,
        functionName: "refund",
        args: [p.orderId as Hex, REFUND_REASON[reason]],
      },
      { purpose: "refund", subject: p.id },
    )
    if (sent.status !== "mined") throw new Error(`refund of ${p.id} failed on chain (${sent.hash})`)
    await db.transaction((tx) =>
      applyChain(tx, p.id, "refunded", { refundTx: sent.hash, endedAt: new Date() }),
    )
    return null
  } catch (e) {
    if (e instanceof Refused) {
      await raiseAlarm(db, "refund-refused", `Refund of ${p.id} refused: ${e.errorName}`, {
        subject: p.id,
      })
      return null
    }
    if (e instanceof LaneBusy) return { afterMs: 5_000 }
    throw e
  }
}

/**
 * After a refund or a reclaim: did the bill arrive after all? Asked every 10 minutes for a day. A late delivery is
 * recorded as Delivered after refund, with its token for the payer; the loss is logged.
 */
/** An Africa's Talking send asked about again: its callback if one came, else `find`. */
async function atRecheck(
  last: AttemptRow,
  kobo: bigint,
): Promise<{ answer: Answer; outcome: ProviderOutcome }> {
  const called = last.callback as { status?: unknown; value?: unknown } | null
  let status = called?.status ?? null
  let answer: Answer = { status: 200, body: called }
  if (status !== "Success" && status !== "Failed" && last.providerRef) {
    answer = await africasTalking().find(last.providerRef)
    status = atFindStatus(answer) ?? status
  }
  const to = (last.body as { recipients?: { phoneNumber?: string }[] }).recipients?.[0]
  const outcome = atStatusOutcome(status, {
    requestId: last.requestId,
    ref: last.providerRef ?? "",
    phone: (to?.phoneNumber ?? "").replace(/\D/g, ""),
    value: called?.value,
    expectedKobo: kobo,
  })
  return { answer, outcome }
}

export async function lateCheck(db: Db, paymentId: string, now = Date.now()): Promise<Next> {
  const [p] = await db.select().from(payment).where(eq(payment.id, paymentId))
  if (!p || !["refunded", "reclaimed"].includes(p.status)) return null
  const ended = p.endedAt?.getTime() ?? now
  if (now - ended > LATE_CHECK_FOR_MS) return null
  const [last] = await db
    .select()
    .from(attempt)
    .where(and(eq(attempt.paymentId, p.id), sql`${attempt.state} <> 'prepared'`))
    .orderBy(desc(attempt.createdAt))
    .limit(1)
  if (!last) return null
  const { answer, outcome } = last.providerRef
    ? await atRecheck(last, p.kobo)
    : isPaybetaBody(last.body)
      ? await paybeta()
          .query(last.requestId)
          .then((a) => ({ answer: a, outcome: paybetaQueryOutcome(a) }))
      : await vtpass()
          .requery(last.requestId)
          .then((a) => ({ answer: a, outcome: outcomeOf(a, "requery") }))
  if (outcome.kind === "delivered" && outcome.delivery.requestId === last.requestId) {
    await saveAnswer(db, last, "requery", answer, outcome)
    await db.transaction((tx) =>
      movePayment(tx, p.id, "delivered_after_refund", {
        deliveredAt: new Date(),
        secretsEnc: sealJson(outcome.delivery.secrets),
        providerReference: outcome.delivery.reference,
      }),
    )
    await raiseAlarm(
      db,
      "delivered-after-refund",
      `Payment ${p.id} was delivered after its money went back`,
      {
        subject: p.id,
        usd: p.usd.toString(),
      },
    )
    return null
  }
  return { afterMs: LATE_CHECK_EVERY_MS }
}

// ------------------------------------------------------------------ the ops console (S07)

/**
 * Refund now, from the ops console: only for a payment left unresolved whose last answer was a definite failure
 * (the caller checks); the same `refund` from the refunder's lane as every refund. Returns the transaction.
 */
export async function refundFailedNow(db: Db, paymentId: string): Promise<string | null> {
  const [p] = await db.select().from(payment).where(eq(payment.id, paymentId))
  if (!p || p.status !== "unresolved") return null
  await startRefund(db, p, "BillerFailed")
  const [after] = await db
    .select({ tx: payment.refundTx })
    .from(payment)
    .where(eq(payment.id, paymentId))
  return after?.tx ?? null
}

/**
 * Ask the biller again now, from the ops console. The answer is read and shown, never acted on here: a payment
 * still on its way gets its next check moved to now, so the worker's own job (one per payment) acts on it.
 */
export async function requeryNow(
  db: Db,
  paymentId: string,
): Promise<{ outcome: string; moved: boolean } | null> {
  const [a] = await db
    .select({ a: attempt, status: payment.status })
    .from(attempt)
    .innerJoin(payment, eq(payment.id, attempt.paymentId))
    .where(eq(attempt.paymentId, paymentId))
    .orderBy(desc(attempt.createdAt))
    .limit(1)
  if (!a) return null
  let outcome: string
  if (a.a.providerRef) {
    const answer = await africasTalking().find(a.a.providerRef)
    outcome = String(atFindStatus(answer) ?? "no answer")
  } else if (isPaybetaBody(a.a.body)) {
    outcome = paybetaQueryOutcome(await paybeta().query(a.a.requestId)).kind
  } else {
    const answer = await vtpass().requery(a.a.requestId)
    outcome = outcomeOf(answer, "requery").kind
  }
  const onItsWay = ["held", "sent", "taking_longer"].includes(a.status)
  if (onItsWay && a.a.live)
    await db.update(attempt).set({ nextCheckAt: new Date() }).where(eq(attempt.id, a.a.id))
  return { outcome, moved: onItsWay && a.a.live }
}
