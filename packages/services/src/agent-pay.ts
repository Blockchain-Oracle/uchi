/**
 * What an AI app does with its token (acceptance/S05.md D-S05-6 to D-S05-9): quote, pay a saved bill inside its
 * allowance, buy with its own card, read, and stop. The web only stores a payment and queues it; the worker signs
 * `PayBill` with the agent key and relays `payBillWithSig`, so keys never reach the web. A refusal is mined on purpose
 * (a fixed gas limit) as the proof the chain said no, within a daily budget. Everything the model reads is built field
 * by field here (Codex #14); a token or PIN goes only to the card, in `meta`.
 */
import type {
  BillAsk,
  LinkView,
  McpAllowance,
  McpBill,
  McpBillStage,
  McpPurchase,
  McpRefusal,
  McpStrip,
  PrivatePayment,
  PurchaseView,
} from "@uchi/api"
import { addresses, allowancesAbi, billProofOf, payBillTypedData } from "@uchi/chain"
import {
  AGENT_PAY_GAS,
  AGENT_PAY_WAIT_MS,
  AGENT_PURCHASE_MAX_CENTS,
  AGENT_PURCHASE_WAIT_MS,
  AGENT_QUOTE_TTL_MS,
  AGENT_REFUSALS_ALL_PER_DAY,
  AGENT_REFUSALS_PER_DAY,
  AGENT_SHOP_CODES,
  WALLET_SEND_MARGIN_MS,
} from "@uchi/config"
import {
  type ConditionId,
  type DeclineReason,
  maskName,
  type PaymentStatus,
  REFUSED_ON_AEVUM,
  sameName,
} from "@uchi/core"
import {
  account,
  agentAllowance,
  agentPay,
  agentRefusal,
  card,
  type Db,
  oauthGrant,
  payment,
  quote,
  savedBill,
} from "@uchi/db"
import { localeTag, t, tMaybe } from "@uchi/i18n"
import { simulatePurchase } from "@uchi/issuers"
import { and, desc, eq, inArray, isNull, lt } from "drizzle-orm"
import type { Hex } from "viem"
import { agentKeyAccount } from "./agent-keys.ts"
import {
  type AllowanceRow,
  allowanceView,
  type GrantRow,
  liveAllowance,
  refusalCondition,
  refusalsToday,
  refusalViews,
  stopFromChat,
} from "./agents.ts"
import type { Viewer } from "./auth.ts"
import { issuer, lithicEnv, purchaseFor } from "./cards.ts"
import { serviceRow } from "./catalogue.ts"
import { readOrders } from "./chain.ts"
import { newId, openJson } from "./crypto.ts"
import { deviceFrom, makeDevice } from "./device.ts"
import { env } from "./env.ts"
import { enqueue, QUEUES } from "./jobs.ts"
import { LaneBusy, Refused, send } from "./lanes.ts"
import { cancelLink, makeLink, viewLink } from "./links.ts"
import { addNotice } from "./notices.ts"
import { notify, topics } from "./notify.ts"
import { payingPaused } from "./ops.ts"
import { applyChain, movePayment, type PaymentRow, type QuoteRow } from "./payments.ts"
import { makePreview, signQuote, storedOrder } from "./quotes.ts"

export type AgentCtx = { grant: GrantRow; viewer: Viewer; allowance: AllowanceRow | null }

type Condition = { kind: "condition"; id: ConditionId; values: Record<string, string> }
const condition = (id: ConditionId, values: Record<string, string | number> = {}): Condition => ({
  kind: "condition",
  id,
  values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)])),
})
export type McpAnswer<T> = { kind: "ok"; card: T; meta?: Record<string, unknown> } | Condition

const appUrl = (path: string) => `${env.appOrigin()}${path}`
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const shortDate = (d: Date | number) =>
  new Date(d).toLocaleDateString(localeTag(), {
    day: "numeric",
    month: "short",
    timeZone: "Africa/Lagos",
  })

/** The connection behind a token, its account, and its live allowance. */
export async function agentCtx(db: Db, grantId: string): Promise<AgentCtx | null> {
  const [row] = await db
    .select({ g: oauthGrant, a: account })
    .from(oauthGrant)
    .innerJoin(account, eq(account.id, oauthGrant.accountId))
    .where(and(eq(oauthGrant.id, grantId), isNull(oauthGrant.revokedAt)))
  if (!row) return null
  return {
    grant: row.g,
    viewer: {
      accountId: row.a.id,
      address: row.a.address as Hex,
      recipientSalt: row.a.recipientSalt as Hex,
      contactPhone: row.a.contactPhone,
    },
    allowance: await liveAllowance(db, grantId),
  }
}

async function stripOf(ctx: AgentCtx, row: AllowanceRow | null): Promise<McpStrip | null> {
  if (!row) return null
  const v = await allowanceView(row)
  return {
    appName: ctx.grant.appName,
    state: v.state,
    spent: v.spent,
    cap: v.cap,
    left: v.left,
    resetAt: v.periodEndsAt,
    endsAt: v.endsAt,
    allowanceUrl: appUrl(`/autopay/${ctx.grant.id}`),
    revokeTx: v.revokeTx,
  }
}

/** Why this connection can't pay now: no allowance yet, stopped, or past its end. */
async function cannotPay(db: Db, ctx: AgentCtx): Promise<Condition | null> {
  const app = ctx.grant.appName
  if (!ctx.grant.scopes.includes("pay"))
    return condition("no-allowance", { app, grant: ctx.grant.id })
  const live = ctx.allowance
  if (!live) {
    const [last] = await db
      .select()
      .from(agentAllowance)
      .where(and(eq(agentAllowance.grantId, ctx.grant.id), eq(agentAllowance.state, "stopped")))
      .orderBy(desc(agentAllowance.createdAt))
      .limit(1)
    return last
      ? condition("allowance-stopped", {
          app,
          date: shortDate(last.stoppedAt ?? last.createdAt),
          grant: ctx.grant.id,
        })
      : condition("no-allowance", { app, grant: ctx.grant.id })
  }
  if (live.state === "stopping")
    return condition("allowance-stopped", { app, date: shortDate(Date.now()), grant: ctx.grant.id })
  if (live.endsAt.getTime() <= Date.now())
    return condition("allowance-not-active", {
      app,
      startsOrEnded: t("condition.allowance-not-active.ended"),
      date: shortDate(live.endsAt),
      id: ctx.grant.id,
    })
  return null
}

// ------------------------------------------------------------------ the bill card

const STAGE: Record<PaymentStatus, McpBillStage> = {
  signing: "paying",
  held: "held",
  sent: "delivering",
  taking_longer: "delivering",
  unresolved: "delivering",
  delivered: "delivered",
  refunding: "refunding",
  refunded: "refunded",
  reclaimed: "refunded",
  not_funded: "not_funded",
  delivered_after_refund: "delivered",
}

async function serviceName(db: Db, serviceId: string) {
  return (await serviceRow(db, serviceId))?.name ?? serviceId
}

/** A payment as the chat sees it; its secrets only to the account's own connection, in `meta`. */
async function billOfPayment(
  db: Db,
  ctx: AgentCtx | null,
  p: PaymentRow,
  q: QuoteRow,
): Promise<{ card: McpBill; meta: Record<string, unknown> }> {
  const [pay] = await db.select().from(agentPay).where(eq(agentPay.quoteId, q.id))
  let refusal: McpRefusal | null = null
  if (pay?.refusalId) {
    const [r] = await db.select().from(agentRefusal).where(eq(agentRefusal.id, pay.refusalId))
    if (r) {
      const c = refusalCondition(r.errorName, r.args, ctx?.grant.appName ?? "The app")
      refusal = { condition: c.condition, values: c.values, txHash: r.txHash }
    }
  }
  let stage = STAGE[p.status]
  if (refusal) stage = "refused"
  const row =
    ctx && p.agentAllowanceId
      ? ((
          await db.select().from(agentAllowance).where(eq(agentAllowance.id, p.agentAllowanceId))
        )[0] ?? null)
      : null
  const own = !!ctx && ctx.viewer.accountId === p.accountId
  const secrets =
    own && p.secretsEnc ? openJson<NonNullable<PrivatePayment["secrets"]>>(p.secretsEnc) : null
  // a refused bill can still be paid by its owner: the saved bill's page (an id, never the number the model could read)
  let payYourself: string | null = null
  if (refusal && own) {
    const ask = q.ask as BillAsk
    const [saved] = await db
      .select({ id: savedBill.id })
      .from(savedBill)
      .where(
        and(
          eq(savedBill.accountId, p.accountId),
          eq(savedBill.serviceId, ask.serviceId),
          eq(savedBill.number, ask.number),
        ),
      )
    payYourself = appUrl(saved ? `/bills/${saved.id}` : `/pay/${p.kind}`)
  }
  return {
    card: {
      view: "bill",
      stage,
      quoteId: q.id,
      paymentId: p.id,
      linkId: p.linkId,
      billKind: p.kind,
      serviceId: p.serviceId,
      serviceName: await serviceName(db, p.serviceId),
      plan: q.planName,
      numberLast4: p.numberLast4,
      holder: maskName(p.verifiedName),
      kobo: p.kobo.toString(),
      usd: p.usd.toString(),
      expiresAt: null,
      deliverBy: p.deliverBy?.toISOString() ?? null,
      payUrl: payYourself,
      receiptUrl: `${env.siteOrigin()}/r/${p.receiptSlug}`,
      fundTx: p.fundTx,
      releaseTx: p.releaseTx,
      refundTx: p.refundTx ?? p.reclaimTx,
      reason: p.reason,
      coverage: null,
      refusal,
      strip: ctx && own ? await stripOf(ctx, row) : null,
      testNetwork: true,
    },
    meta: secrets ? { secrets } : {},
  }
}

function billOfLink(link: LinkView, serviceNameText: string): McpBill {
  const p = link.payment
  return {
    view: "bill",
    stage:
      link.state === "cancelled"
        ? "cancelled"
        : link.state === "expired"
          ? "expired"
          : p
            ? STAGE[p.status]
            : "link",
    quoteId: null,
    paymentId: p?.id ?? null,
    linkId: link.id,
    billKind: link.bill.kind,
    serviceId: link.bill.serviceId,
    serviceName: serviceNameText,
    plan: link.bill.plan,
    numberLast4: link.bill.numberLast4,
    holder: link.bill.nameMasked,
    kobo: link.bill.kobo,
    usd: p?.usd ?? "0",
    expiresAt: link.expiresAt,
    deliverBy: p?.deliverBy ?? null,
    payUrl: appUrl(`/p/${link.id}`),
    receiptUrl: p ? `${env.siteOrigin()}/r/${p.slug}` : null,
    fundTx: p?.held.tx ?? null,
    releaseTx: p?.delivered.tx ?? null,
    refundTx: p?.refunded.tx ?? p?.reclaimed.tx ?? null,
    reason: link.note,
    coverage: null,
    refusal: null,
    strip: null,
    testNetwork: true,
  }
}

// ------------------------------------------------------------------ quote

/**
 * `quote`: with a live allowance, a quote this connection may pay (10 minutes); otherwise a pay link for a person to
 * pay (made in the account's name when signed in; signed out, a key to cancel it comes back too).
 */
export async function mcpQuote(
  db: Db,
  ctx: AgentCtx | null,
  ask: BillAsk,
  opts: { askedBy: string; note?: string | undefined },
): Promise<McpAnswer<McpBill> & { linkKey?: string }> {
  const now = Date.now()
  if (ctx && !(await cannotPay(db, ctx)) && ctx.allowance) {
    const live = ctx.allowance
    const preview = await makePreview(db, ask, ctx.viewer.accountId, now)
    if (preview.kind !== "preview")
      return preview.kind === "condition"
        ? condition(preview.id, preview.values)
        : condition("biller-unavailable")
    const payer = {
      id: ctx.viewer.accountId,
      address: ctx.viewer.address,
      recipientSalt: ctx.viewer.recipientSalt,
    }
    let signed = await signQuote(
      db,
      preview.preview.previewId,
      payer,
      now,
      undefined,
      AGENT_QUOTE_TTL_MS,
    )
    if (signed.kind === "price-moved")
      signed = await signQuote(
        db,
        signed.preview.previewId,
        payer,
        now,
        undefined,
        AGENT_QUOTE_TTL_MS,
      )
    if (signed.kind !== "signed") {
      if (signed.kind === "condition") return condition(signed.id, signed.values)
      return condition("agent-quote-gone")
    }
    const s = signed.quote
    await db.update(quote).set({ grantId: ctx.grant.id }).where(eq(quote.id, s.row.id))
    const inAllowance = live.bills.some(
      (b) => b.recipientHash.toLowerCase() === s.order.recipientHash.toLowerCase(),
    )
    const v = await allowanceView(live)
    const left = v.left === null ? null : BigInt(v.left)
    const covered =
      inAllowance && left !== null && s.order.amount <= left && s.order.amount <= live.maxPerSpend
    return {
      kind: "ok",
      card: {
        view: "bill",
        stage: "quote",
        quoteId: s.row.id,
        paymentId: null,
        linkId: null,
        billKind: s.priced.ask.kind,
        serviceId: s.priced.ask.serviceId,
        serviceName: await serviceName(db, s.priced.ask.serviceId),
        plan: s.priced.bill.planName,
        numberLast4: s.priced.ask.number.slice(-4),
        holder: maskName(s.priced.verifiedName),
        kobo: s.priced.bill.kobo.toString(),
        usd: s.order.amount.toString(),
        expiresAt: new Date(s.order.payBy * 1000).toISOString(),
        deliverBy: null,
        payUrl: null,
        receiptUrl: null,
        fundTx: null,
        releaseTx: null,
        refundTx: null,
        reason: null,
        coverage: { inAllowance, covered, left: v.left, most: live.maxPerSpend.toString() },
        refusal: null,
        strip: await stripOf(ctx, live),
        testNetwork: true,
      },
    }
  }
  // a pay link for a person
  let actor: { viewer: Viewer | null; device: { id: string; accountId: string | null } | null }
  let linkKey: string | undefined
  if (ctx) actor = { viewer: ctx.viewer, device: null }
  else {
    const made = await makeDevice(db)
    actor = { viewer: null, device: made.device }
    linkKey = made.token
  }
  const made = await makeLink(db, actor, { ask, askedBy: opts.askedBy, note: opts.note }, now)
  if (made.kind !== "made") {
    if (made.kind === "condition") return condition(made.id, made.values)
    return condition("biller-unavailable")
  }
  const card = billOfLink(made.link, await serviceName(db, made.link.bill.serviceId))
  return linkKey ? { kind: "ok", card, linkKey } : { kind: "ok", card }
}

// ------------------------------------------------------------------ pay_bill

/** Waits (up to `AGENT_PAY_WAIT_MS`) for the worker, then answers the card as it stands; the card keeps following. */
async function waitForPay(db: Db, ctx: AgentCtx, quoteId: string): Promise<McpAnswer<McpBill>> {
  const until = Date.now() + AGENT_PAY_WAIT_MS
  for (;;) {
    const [pay] = await db.select().from(agentPay).where(eq(agentPay.quoteId, quoteId))
    if (!pay?.paymentId) return condition("agent-quote-gone")
    const done = pay.state !== "queued" && pay.state !== "sending"
    if (done || Date.now() >= until) {
      const [row] = await db
        .select({ p: payment, q: quote })
        .from(payment)
        .innerJoin(quote, eq(quote.id, payment.quoteId))
        .where(eq(payment.id, pay.paymentId))
      if (!row) return condition("agent-quote-gone")
      const b = await billOfPayment(db, ctx, row.p, row.q)
      return { kind: "ok", card: b.card, meta: b.meta }
    }
    await sleep(800)
  }
}

/**
 * `pay_bill { quoteId, reason }`: this connection's own live quote, used once (a second call answers the same payment,
 * Codex #6), a saved name that changed stops it, then the payment is stored and queued for the worker.
 */
export async function mcpPayBill(
  db: Db,
  ctx: AgentCtx,
  quoteId: string,
  reason: string,
): Promise<McpAnswer<McpBill>> {
  const [q] = await db.select().from(quote).where(eq(quote.id, quoteId))
  if (!q || q.grantId !== ctx.grant.id || q.accountId !== ctx.viewer.accountId || !q.orderId)
    return condition("agent-quote-gone")
  const [existing] = await db.select().from(agentPay).where(eq(agentPay.quoteId, q.id))
  if (existing) return waitForPay(db, ctx, q.id)
  const blocked = await cannotPay(db, ctx)
  if (blocked) return blocked
  const live = ctx.allowance
  const order = storedOrder(q)
  if (!live || !order || order.payBy * 1000 - Date.now() < WALLET_SEND_MARGIN_MS)
    return condition("agent-quote-gone")
  const ask = q.ask as BillAsk
  // the name the owner accepted for this number must still be the one the biller gives (D-S05-6)
  const [saved] = await db
    .select()
    .from(savedBill)
    .where(
      and(
        eq(savedBill.accountId, ctx.viewer.accountId),
        eq(savedBill.serviceId, ask.serviceId),
        eq(savedBill.number, ask.number),
      ),
    )
  if (saved?.verifiedName && q.verifiedName && !sameName(saved.verifiedName, q.verifiedName))
    return condition("name-changed")

  const paymentId = newId("p")
  const claimed = await db.transaction(async (tx) => {
    const [used] = await tx
      .update(quote)
      .set({ usedAt: new Date() })
      .where(and(eq(quote.id, q.id), isNull(quote.usedAt)))
      .returning({ id: quote.id })
    if (!used) return false
    await tx.insert(payment).values({
      id: paymentId,
      accountId: ctx.viewer.accountId,
      quoteId: q.id,
      orderId: q.orderId as string,
      kind: ask.kind,
      serviceId: ask.serviceId,
      number: ask.number,
      numberLast4: ask.number.slice(-4),
      verifiedName: q.verifiedName,
      kobo: q.kobo,
      usd: q.usd,
      receiptSlug: newId("r").slice(2),
      agentAllowanceId: live.id,
      reason: reason.trim() || null,
    })
    await tx.insert(agentPay).values({ quoteId: q.id, agentAllowanceId: live.id, paymentId })
    return true
  })
  if (claimed) {
    await enqueue(QUEUES.relay, { kind: "agent-pay", id: q.id }, { singletonKey: `pay:${q.id}` })
    await notify(db, topics.account(ctx.viewer.accountId)).catch(() => undefined)
  }
  return waitForPay(db, ctx, q.id)
}

type PayRow = {
  ap: typeof agentPay.$inferSelect
  q: QuoteRow
  p: PaymentRow
  a: AllowanceRow
  g: GrantRow
  address: string
}

/** If the order is held on chain as quoted, the payment is held and goes to fulfilment (the S02 path, unchanged). */
async function settleIfHeld(db: Db, row: PayRow, txHash: Hex | null): Promise<boolean> {
  const [order] = await readOrders([row.p.orderId as Hex])
  if (!order || order.status === "none") return false
  if (order.amount !== row.p.usd || order.payer.toLowerCase() !== row.address.toLowerCase()) {
    console.error(`agent order ${row.p.orderId} is on chain but not as quoted`)
    return false
  }
  await db.transaction(async (tx) => {
    await applyChain(tx, row.p.id, order.status, {
      ...(txHash ? { fundTx: txHash } : {}),
      heldAt: new Date(),
      deliverBy: new Date(order.deliverBy * 1000),
    })
    await tx
      .update(agentPay)
      .set({ state: "paid", ...(txHash ? { txHash } : {}), endedAt: new Date() })
      .where(eq(agentPay.quoteId, row.q.id))
  })
  await enqueue(QUEUES.fulfil, { paymentId: row.p.id }, { singletonKey: row.p.id })
  return true
}

async function endUnpaid(
  db: Db,
  row: PayRow,
  state: "refused" | "failed",
  extra: { error?: string; refusalId?: string; txHash?: string | null } = {},
) {
  await db.transaction(async (tx) => {
    await movePayment(tx, row.p.id, "not_funded", { endedAt: new Date() })
    await tx
      .update(agentPay)
      .set({
        state,
        error: extra.error ?? null,
        refusalId: extra.refusalId ?? null,
        txHash: extra.txHash ?? null,
        endedAt: new Date(),
      })
      .where(eq(agentPay.quoteId, row.q.id))
  })
}

async function recordRefusal(
  db: Db,
  row: PayRow,
  refused: { errorName: string; args: readonly unknown[] },
  txHash: string | null,
) {
  const [r] = await db
    .insert(agentRefusal)
    .values({
      agentAllowanceId: row.a.id,
      accountId: row.p.accountId,
      kind: "bill",
      asked: {
        serviceId: row.p.serviceId,
        numberLast4: row.p.numberLast4,
        kobo: row.p.kobo.toString(),
        usd: row.p.usd.toString(),
      },
      errorName: refused.errorName,
      args: refused.args.map((x) => String(x)),
      txHash,
    })
    .returning({ id: agentRefusal.id })
  await endUnpaid(db, row, "refused", { refusalId: r?.id, txHash })
  if (r) {
    const c = refusalCondition(refused.errorName, refused.args.map(String), row.g.appName)
    await addNotice(db, row.p.accountId, {
      kind: "ai-refused",
      values: { app: row.g.appName, reason: tMaybe(`condition.${c.condition}`, c.values) ?? "" },
      href: `/autopay/${row.g.id}`,
      dedupe: `ai-refused:${r.id}`,
    })
  }
  await notify(db, topics.account(row.p.accountId)).catch(() => undefined)
}

/**
 * The worker: re-checks the connection (Codex #9), signs `PayBill` with the agent key (its deadline is the quote's
 * `payBy`) and relays `payBillWithSig`. A refusal within the day's budget is mined on purpose; past it, it is answered
 * from the simulation. Safe to run again: the chain is read first.
 */
export async function agentPayWork(db: Db, quoteId: string, now = Date.now()): Promise<void> {
  const [row] = await db
    .select({
      ap: agentPay,
      q: quote,
      p: payment,
      a: agentAllowance,
      g: oauthGrant,
      address: account.address,
    })
    .from(agentPay)
    .innerJoin(quote, eq(quote.id, agentPay.quoteId))
    .innerJoin(payment, eq(payment.quoteId, agentPay.quoteId))
    .innerJoin(agentAllowance, eq(agentAllowance.id, agentPay.agentAllowanceId))
    .innerJoin(oauthGrant, eq(oauthGrant.id, agentAllowance.grantId))
    .innerJoin(account, eq(account.id, payment.accountId))
    .where(eq(agentPay.quoteId, quoteId))
  if (!row) return
  if (row.ap.state !== "queued" && row.ap.state !== "sending") return
  if (await settleIfHeld(db, row, null)) return
  if (row.g.revokedAt || !row.g.scopes.includes("pay"))
    return endUnpaid(db, row, "failed", { error: "grant-ended" })
  if (row.a.state !== "active") return endUnpaid(db, row, "failed", { error: "allowance-stopped" })
  const order = storedOrder(row.q)
  if (!order || !row.q.quoteSig || order.payBy * 1000 - now < WALLET_SEND_MARGIN_MS)
    return endUnpaid(db, row, "failed", { error: "agent-quote-gone" })
  // paused by the operator after the quote (S07): nothing is sent
  if ((await payingPaused(db)).paused) return endUnpaid(db, row, "failed", { error: "paused" })

  const deadline = BigInt(order.payBy)
  // a bill outside the tree gets no proof: the chain refuses it with `RecipientNotAllowed`, mined
  const proof =
    billProofOf(
      row.a.bills.map((b) => b.recipientHash as Hex),
      order.recipientHash,
    ) ?? []
  const sig = await agentKeyAccount(row.g.keyIndex).signTypedData(
    payBillTypedData({
      allowanceId: row.a.allowanceId as Hex,
      orderId: row.q.orderId as Hex,
      amount: order.amount,
      deadline,
    }),
  )
  const budget = await refusalsToday(db, row.a.id, now)
  const mayMine = budget.mine < AGENT_REFUSALS_PER_DAY && budget.all < AGENT_REFUSALS_ALL_PER_DAY
  await db.update(agentPay).set({ state: "sending" }).where(eq(agentPay.quoteId, quoteId))
  try {
    const sent = await send(
      db,
      "relayer",
      {
        to: addresses.allowances,
        abi: allowancesAbi,
        functionName: "payBillWithSig",
        args: [row.a.allowanceId as Hex, order, row.q.quoteSig as Hex, proof, deadline, sig],
      },
      {
        purpose: "agent-pay",
        subject: row.p.id,
        ...(mayMine ? { mineRefusal: AGENT_PAY_GAS } : {}),
      },
    )
    if (sent.refused) return recordRefusal(db, row, sent.refused, sent.hash)
    if (sent.status === "mined" && (await settleIfHeld(db, row, sent.hash))) return
    // mined as failed without a known reason
    return recordRefusal(db, row, { errorName: "Reverted", args: [] }, sent.hash)
  } catch (e) {
    if (e instanceof LaneBusy) {
      await db.update(agentPay).set({ state: "queued" }).where(eq(agentPay.quoteId, quoteId))
      throw e
    }
    if (!(e instanceof Refused)) throw e
    if (await settleIfHeld(db, row, null)) return
    return recordRefusal(db, row, e, null)
  }
}

// ------------------------------------------------------------------ order_status, cancel_bill

/** `order_status { id }`: a payment (`p_…`), this connection's quote (`q_…`) or a pay link. */
/**
 * The sweep: a pay still queued or being sent, or a chat Stop not yet mined, whose job a restart dropped. Both jobs
 * are safe to run again (the chain is read first), and the singleton key keeps one in the queue.
 */
export async function requeueAgentWork(db: Db, now = Date.now()): Promise<void> {
  const before = new Date(now - 30_000)
  const pays = await db
    .select({ id: agentPay.quoteId })
    .from(agentPay)
    .where(and(inArray(agentPay.state, ["queued", "sending"]), lt(agentPay.createdAt, before)))
  for (const p of pays)
    await enqueue(QUEUES.relay, { kind: "agent-pay", id: p.id }, { singletonKey: `pay:${p.id}` })
  const stops = await db
    .select({ id: agentAllowance.id })
    .from(agentAllowance)
    .where(
      and(
        eq(agentAllowance.state, "stopping"),
        inArray(agentAllowance.stoppedBy, ["chat", "disconnect"]),
      ),
    )
  for (const s of stops)
    await enqueue(QUEUES.relay, { kind: "agent-stop", id: s.id }, { singletonKey: `stop:${s.id}` })
}

export async function mcpBillStatus(
  db: Db,
  ctx: AgentCtx | null,
  id: string,
): Promise<McpAnswer<McpBill> | null> {
  if (/^[pq]_[a-z0-9]{8,32}$/.test(id)) {
    const [row] = await db
      .select({ p: payment, q: quote })
      .from(payment)
      .innerJoin(quote, eq(quote.id, payment.quoteId))
      .where(id.startsWith("p_") ? eq(payment.id, id) : eq(payment.quoteId, id))
    if (!row) return null
    const b = await billOfPayment(db, ctx, row.p, row.q)
    return { kind: "ok", card: b.card, meta: b.meta }
  }
  if (/^[A-Za-z0-9_-]{22}$/.test(id)) {
    const link = await viewLink(db, id, { viewer: ctx?.viewer ?? null, device: null })
    if (!link) return null
    return { kind: "ok", card: billOfLink(link, await serviceName(db, link.bill.serviceId)) }
  }
  return null
}

/** `cancel_bill`: a pay link nobody is paying, by its owner (the connection's account, or the key it was made with). */
export async function mcpCancelBill(
  db: Db,
  ctx: AgentCtx | null,
  linkId: string,
  linkKey: string | null,
): Promise<McpAnswer<McpBill> | null> {
  const device = !ctx && linkKey ? await deviceFrom(db, linkKey) : null
  const r = await cancelLink(db, linkId, { viewer: ctx?.viewer ?? null, device })
  if (!r) return null
  if (r.kind === "condition") return condition(r.id, r.values)
  return { kind: "ok", card: billOfLink(r.link, await serviceName(db, r.link.bill.serviceId)) }
}

// ------------------------------------------------------------------ the AI app's card

function purchaseCard(v: PurchaseView, strip: McpStrip | null, reason: string | null): McpPurchase {
  return {
    view: "purchase",
    purchaseId: v.id,
    status: v.status,
    shop: v.shop,
    shopKind: v.shopKind,
    asked: v.asked,
    held: v.held,
    captured: v.captured,
    returned: v.returned,
    holdTx: v.holdTx,
    refusalTx: v.refusalTx,
    decline: v.declineReason ? { reason: v.declineReason, values: v.declineValues ?? {} } : null,
    decidedMs: v.decidedMs,
    expiresAt: v.expiresAt,
    last4: v.last4,
    reason,
    strip,
  }
}

/** A shop's name as the card network carries it: letters, digits and a few marks, short. */
const shopDescriptor = (s: string) =>
  s
    .replace(/[^A-Za-z0-9 &.'-]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 22)
    .toUpperCase() || "SHOP"

/**
 * `card_purchase { shop, amount, kind, reason }`: on the test network the issuer's simulator asks the gateway, exactly
 * as Try the card; the gateway holds on Aevum or declines (a refusal mined within its budget). Never a card number.
 */
export async function mcpCardPurchase(
  db: Db,
  ctx: AgentCtx,
  input: { shop: string; cents: number; kind: number; reason: string },
): Promise<McpAnswer<McpPurchase>> {
  const blocked = await cannotPay(db, ctx)
  if (blocked) return blocked
  const live = ctx.allowance
  const app = ctx.grant.appName
  if (!live?.cardId) return condition("agent-no-card", { app, id: ctx.grant.id })
  const [c] = await db.select().from(card).where(eq(card.id, live.cardId))
  if (!c?.issuerToken || c.state !== "ready")
    return condition("agent-no-card", { app, id: ctx.grant.id })
  if (input.cents < 1 || input.cents > AGENT_PURCHASE_MAX_CENTS) return condition("card-terms")
  const mcc = AGENT_SHOP_CODES[input.kind]
  if (!mcc) return condition("card-terms")
  const shop = shopDescriptor(input.shop)
  const r = await simulatePurchase(issuer(), lithicEnv() === "sandbox", {
    cardToken: c.issuerToken,
    cents: input.cents,
    shop,
    mcc,
  })
  const until = Date.now() + AGENT_PURCHASE_WAIT_MS
  let view: PurchaseView | null = null
  while (Date.now() < until) {
    view = await purchaseFor(db, ctx.viewer.accountId, { issuerToken: r.token })
    if (view && view.status !== "deciding") break
    await sleep(500)
  }
  const reason = input.reason.trim() || null
  // a slow network or Uchi's own check is a decline, not a refusal: only what Aevum refused is listed as one
  const refusedOnAevum =
    view?.status === "declined" &&
    (!!view.refusalTx || REFUSED_ON_AEVUM.has(view.declineReason as DeclineReason))
  if (view && refusedOnAevum) {
    await db
      .insert(agentRefusal)
      .values({
        agentAllowanceId: live.id,
        accountId: ctx.viewer.accountId,
        kind: "card",
        asked: { shop, shopKind: String(input.kind), usd: view.asked },
        errorName: view.declineReason ?? "declined",
        args: Object.entries(view.declineValues ?? {}).map(([k, v]) => `${k}=${v}`),
        txHash: view.refusalTx,
      })
      .catch(() => undefined)
  }
  const strip = await stripOf(ctx, live)
  if (!view)
    return {
      kind: "ok",
      card: {
        view: "purchase",
        purchaseId: null,
        status: "deciding",
        shop,
        shopKind: input.kind,
        asked: String(input.cents * 10_000),
        held: "0",
        captured: "0",
        returned: "0",
        holdTx: null,
        refusalTx: null,
        decline: null,
        decidedMs: null,
        expiresAt: null,
        last4: c.last4,
        reason,
        strip,
      },
    }
  return { kind: "ok", card: purchaseCard(view, strip, reason) }
}

/** `purchase_status` (card only): where one of the app's purchases stands. */
export async function mcpPurchaseStatus(
  db: Db,
  ctx: AgentCtx,
  purchaseId: string,
): Promise<McpAnswer<McpPurchase> | null> {
  const v = await purchaseFor(db, ctx.viewer.accountId, { id: purchaseId })
  if (!v) return null
  const [c] = await db.select({ g: card.agentGrantId }).from(card).where(eq(card.id, v.cardId))
  if (c?.g !== ctx.grant.id) return null
  return { kind: "ok", card: purchaseCard(v, await stripOf(ctx, ctx.allowance), null) }
}

// ------------------------------------------------------------------ reading

/** `my_allowance` and the allowance card: the sentence, spent and left on chain, bills, card, payments, refusals. */
export async function mcpAllowance(db: Db, ctx: AgentCtx): Promise<McpAllowance> {
  const [row] = ctx.allowance
    ? [ctx.allowance]
    : await db
        .select()
        .from(agentAllowance)
        .where(and(eq(agentAllowance.grantId, ctx.grant.id), eq(agentAllowance.state, "stopped")))
        .orderBy(desc(agentAllowance.createdAt))
        .limit(1)
  const v = row ? await allowanceView(row) : null
  const [c] = row?.cardId ? await db.select().from(card).where(eq(card.id, row.cardId)) : []
  const ids = (
    await db
      .select({ id: agentAllowance.id })
      .from(agentAllowance)
      .where(eq(agentAllowance.grantId, ctx.grant.id))
  ).map((r) => r.id)
  const pays = ids.length
    ? await db
        .select()
        .from(payment)
        .where(and(eq(payment.accountId, ctx.viewer.accountId)))
        .orderBy(desc(payment.createdAt))
        .limit(40)
    : []
  const refusals = await refusalViews(db, ids, ctx.grant.appName, 5)
  return {
    view: "allowance",
    grantId: ctx.grant.id,
    appName: ctx.grant.appName,
    agentKey: ctx.grant.agentKey,
    state: v?.state ?? "none",
    cap: v?.cap ?? null,
    most: v?.most ?? null,
    period: v?.period ?? null,
    spent: v?.spent ?? null,
    left: v?.left ?? null,
    resetAt: v?.periodEndsAt ?? null,
    endsAt: v?.endsAt ?? null,
    bills: (row?.bills ?? []).map((b) => ({
      label: b.label,
      billKind: b.kind,
      serviceId: b.serviceId,
      numberLast4: b.numberLast4,
      holder: maskName(b.verifiedName),
    })),
    card: c
      ? {
          last4: c.last4,
          shopKinds: [0, 1, 2, 3, 4].filter((k) => ((c.shopKinds >> k) & 1) === 1),
          state: c.state,
        }
      : null,
    payments: pays
      .filter(
        (p) => p.agentAllowanceId && ids.includes(p.agentAllowanceId) && p.status !== "not_funded",
      )
      .slice(0, 5)
      .map((p) => ({
        paymentId: p.id,
        serviceId: p.serviceId,
        numberLast4: p.numberLast4,
        kobo: p.kobo.toString(),
        usd: p.usd.toString(),
        status: p.status,
        createdAt: p.createdAt.toISOString(),
      })),
    refusals: refusals.map((r) => ({
      kind: r.kind,
      condition: r.condition,
      values: r.values,
      txHash: r.txHash,
      createdAt: r.createdAt,
    })),
    approveTx: v?.approveTx ?? null,
    revokeTx: v?.revokeTx ?? null,
    allowanceUrl: appUrl(`/autopay/${ctx.grant.id}`),
    connectUrl: appUrl(`/connect?grant=${ctx.grant.id}`),
  }
}

/** `my_bills`: the saved bills, last digits and holder, and whether each is in the allowance. */
export async function mcpBills(db: Db, ctx: AgentCtx) {
  const bills = await db
    .select()
    .from(savedBill)
    .where(eq(savedBill.accountId, ctx.viewer.accountId))
    .orderBy(desc(savedBill.createdAt))
    .limit(30)
  const allowed = new Set((ctx.allowance?.bills ?? []).map((b) => b.savedBillId))
  return bills.map((b) => ({
    savedBillId: b.id,
    label: b.label,
    billKind: b.kind,
    serviceId: b.serviceId,
    variant: b.variant,
    numberLast4: b.number.slice(-4),
    holder: maskName(b.verifiedName),
    inAllowance: allowed.has(b.id),
  }))
}

/** A saved bill's full ask, for `quote { savedBillId }` (the number never goes to the model). */
export async function savedBillAsk(db: Db, ctx: AgentCtx, savedBillId: string) {
  const [b] = await db
    .select()
    .from(savedBill)
    .where(and(eq(savedBill.id, savedBillId), eq(savedBill.accountId, ctx.viewer.accountId)))
  return b ?? null
}

/** `my_payments`: the latest payments and where each stands. */
export async function mcpPayments(db: Db, ctx: AgentCtx) {
  const rows = await db
    .select()
    .from(payment)
    .where(eq(payment.accountId, ctx.viewer.accountId))
    .orderBy(desc(payment.createdAt))
    .limit(10)
  return rows
    .filter((p) => p.status !== "not_funded" || p.agentAllowanceId)
    .map((p) => ({
      paymentId: p.id,
      billKind: p.kind,
      serviceId: p.serviceId,
      numberLast4: p.numberLast4,
      kobo: p.kobo.toString(),
      usd: p.usd.toString(),
      status: p.status,
      byThisApp: !!p.agentAllowanceId,
      createdAt: p.createdAt.toISOString(),
    }))
}

/** `allowance_stop` (card only): the agent key revokes; waits up to 15 s for the chain, then answers the card. */
export async function mcpStop(db: Db, ctx: AgentCtx): Promise<McpAllowance> {
  const row = await stopFromChat(db, ctx.grant.id, "chat")
  if (row) {
    const until = Date.now() + 15_000
    while (Date.now() < until) {
      const [now] = await db.select().from(agentAllowance).where(eq(agentAllowance.id, row.id))
      if (now?.state === "stopped") break
      await sleep(800)
    }
  }
  return mcpAllowance(db, { ...ctx, allowance: await liveAllowance(db, ctx.grant.id) })
}
