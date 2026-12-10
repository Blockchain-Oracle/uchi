/**
 * Prices (acceptance/S02.md D-S02-7, D-S02-8). A preview is what review shows, before any account exists; the signed
 * quote is made at prepare time for the payer's account and binds every term in the order the quoter signs. The
 * dollars are naira ÷ the rate, rounded up to the cent, with no margin of ours.
 */
import type { BillAsk, Preview } from "@uchi/api"
import { billHash, hashOrder, type Order, orderTypedData, recipientHash } from "@uchi/chain"
import {
  BILL_LIMITS,
  currencyOf,
  DELIVERY_WINDOW_MS,
  QUOTE_TTL_MS,
  TEST_DELIVERY_WINDOW_MS,
  TEST_NUMBERS_NEVER_DELIVER,
} from "@uchi/config"
import { can, formatRateIn, sameName, usdForKobo } from "@uchi/core"
import { type Db, quote } from "@uchi/db"
import { and, eq, isNull } from "drizzle-orm"
import { type Hex, zeroHash } from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { abroadRate } from "./abroad.ts"
import { type Bill, type BillProblem, billerLabel, isProblem, resolveBill } from "./bills.ts"
import { serviceRow } from "./catalogue.ts"
import { newId, random32 } from "./crypto.ts"
import { env } from "./env.ts"
import { checkNumber, nameCheckProvider } from "./name-check.ts"
import { payingPaused } from "./ops.ts"
import { paybetaMinKobo, viaFor } from "./paybeta.ts"
import { providerDown } from "./provider-health.ts"
import { latestRate, rateIsStale, type StoredRate } from "./rates.ts"

export type Priced = {
  ask: BillAsk
  bill: Bill
  nameCheckId: string | null
  verifiedName: string | null
  rate: StoredRate
  usd: bigint
  deliverWindowS: number
  testWindow: boolean
}

const condition = (
  id: Extract<BillProblem, { kind: "condition" }>["id"],
  values: Record<string, string> = {},
) => ({ kind: "condition", id, values }) as const

/** Prices a bill now: resolve it, check the name, read the rate, and ask the graph whether it can be quoted. */
export async function price(db: Db, ask: BillAsk, now = Date.now()): Promise<Priced | BillProblem> {
  const bill = await resolveBill(db, ask)
  if (isProblem(bill)) return bill
  // VTpass's own system failing takes no new payment through it (Paybeta's bills and Africa's Talking's go on)
  const via = viaFor(bill.request)
  if (via === "vtpass" && (await providerDown(db, "VTpass")))
    return condition("provider-down", { provider: "VTpass" })
  if (via === "paybeta" && (await providerDown(db, "Paybeta")))
    return condition("provider-down", { provider: "Paybeta" })

  let nameCheckId: string | null = null
  let verifiedName: string | null = null
  let customerMin: bigint | null = null
  if (bill.check.kind === "verify") {
    const r = await checkNumber(db, {
      serviceId: ask.serviceId,
      number: ask.number,
      variant: bill.check.type,
    })
    if (r.kind === "not_found") return condition("name-not-found")
    if (r.kind === "provider-down")
      return condition("provider-down", { provider: nameCheckProvider(ask.serviceId) })
    if (r.kind === "unavailable")
      return condition("name-check-unavailable", { biller: billerLabel(ask.serviceId) })
    nameCheckId = r.id
    verifiedName = r.name
    customerMin = r.minimumKobo
  }

  // airtime abroad is priced in its own currency, at its own rate (D-S06-17); everything else in naira
  const abroad = ask.kind === "airtime-abroad" ? await abroadRate(db, ask.serviceId, now) : null
  const rate = ask.kind === "airtime-abroad" ? (abroad?.rate ?? null) : await latestRate(db)
  const service = await serviceRow(db, ask.serviceId)
  const usd = rate ? usdForKobo(bill.kobo, rate.rate) : 0n
  // a typed amount is held to the biller's limits (and the customer's own minimum); a plan's price is the plan's
  const typed = ask.kobo !== undefined
  const minKobo = typed
    ? [service?.minKobo ?? null, customerMin, paybetaMinKobo(bill.request)].reduce<bigint | null>(
        (m, v) => (v === null ? m : m === null || v > m ? v : m),
        null,
      )
    : null
  const verdict = can({
    action: "quote",
    facts: {
      billerUp: service?.up ?? false,
      billerOn: service?.on ?? false,
      paused: (await payingPaused(db)).paused,
      rateStale: ask.kind === "airtime-abroad" ? !abroad || abroad.stale : rateIsStale(rate, now),
      kobo: bill.kobo,
      minKobo,
      maxKobo: typed ? (service?.maxKobo ?? null) : null,
      usd,
      maxItemUsd: BILL_LIMITS.maxItem,
      currency: currencyOf(ask.serviceId),
    },
  })
  if (!verdict.ok) {
    return condition(
      verdict.id,
      Object.fromEntries(Object.entries(verdict.values).map(([k, v]) => [k, String(v)])),
    )
  }
  if (!rate) return condition("rate-unavailable")
  const testWindow = TEST_NUMBERS_NEVER_DELIVER.includes(ask.number)
  return {
    ask,
    bill,
    nameCheckId,
    verifiedName,
    rate,
    usd,
    deliverWindowS: (testWindow ? TEST_DELIVERY_WINDOW_MS : DELIVERY_WINDOW_MS) / 1000,
    testWindow,
  }
}

type QuoteRow = typeof quote.$inferSelect

export function previewOf(row: QuoteRow, now = Date.now()): Preview {
  return {
    previewId: row.id,
    kobo: row.kobo.toString(),
    usd: row.usd.toString(),
    rate: {
      text: formatRateIn(
        { scaled: BigInt(row.rateScaled), decimals: row.rateDecimals },
        currencyOf((row.ask as BillAsk).serviceId),
      ),
      source: row.rateSource,
      at: row.rateAt.toISOString(),
    },
    serverNow: new Date(now).toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    deliverWindowS: row.deliverWindowS,
    testWindow: row.testWindow,
    verifiedName: row.verifiedName,
  }
}

const rowFrom = (p: Priced, id: string, accountId: string | null, now: number) => ({
  id,
  accountId,
  ask: p.ask,
  nameCheckId: p.nameCheckId,
  verifiedName: p.verifiedName,
  planName: p.bill.planName,
  kobo: p.bill.kobo,
  usd: p.usd,
  rateScaled: p.rate.rate.scaled.toString(),
  rateDecimals: p.rate.rate.decimals,
  rateSource: p.rate.source,
  rateAt: p.rate.at,
  deliverWindowS: p.deliverWindowS,
  testWindow: p.testWindow,
  expiresAt: new Date(now + QUOTE_TTL_MS),
})

/** A price for review. Anyone may ask; nothing is signed. */
export async function makePreview(
  db: Db,
  ask: BillAsk,
  accountId: string | null,
  now = Date.now(),
): Promise<{ kind: "preview"; preview: Preview } | BillProblem> {
  const p = await price(db, ask, now)
  if ("kind" in p) return p
  const [row] = await db
    .insert(quote)
    .values(rowFrom(p, newId("pv"), accountId, now))
    .returning()
  if (!row) throw new Error("preview not saved")
  return { kind: "preview", preview: previewOf(row, now) }
}

/**
 * A pay link's terms for its quote (acceptance/S04.md, Codex #3, #12): its chain id, the lease's end as `payBy`, the
 * name checked when the link was made (a different name now stops it) and the link's own bill (a preview of any
 * other bill can't borrow the link).
 */
export type LinkTerms = {
  linkId: Hex
  payBy: number
  expectName: string | null
  ask: BillAsk
}

/** Two asks for the same bill, field by field (the stored JSON may order keys differently). */
export function sameAsk(a: BillAsk, b: BillAsk): boolean {
  const keys = [
    "kind",
    "serviceId",
    "number",
    "variant",
    "plan",
    "kobo",
    "quantity",
    "phone",
  ] as const
  return keys.every((k) => (a[k] ?? null) === (b[k] ?? null))
}

export type SignedQuote = {
  row: QuoteRow
  order: Order
  quoteSig: Hex
  orderId: Hex
  priced: Priced
}

/**
 * The executable quote for `payer`, from the preview the person saw. If the dollars moved since, nothing is signed:
 * the caller shows "Price updated" with the fresh preview.
 */
export async function signQuote(
  db: Db,
  previewId: string,
  payer: { id: string; address: Hex; recipientSalt: Hex },
  now = Date.now(),
  link?: LinkTerms,
  /** An AI app's quote lives longer (acceptance/S05.md, Codex #5): `payBy` and the stored expiry move with it. */
  ttlMs: number = QUOTE_TTL_MS,
): Promise<
  | { kind: "signed"; quote: SignedQuote }
  | { kind: "price-moved"; preview: Preview }
  | { kind: "missing" }
  | BillProblem
> {
  const [seen] = await db
    .select()
    .from(quote)
    .where(and(eq(quote.id, previewId), isNull(quote.orderId)))
  if (!seen || (seen.accountId && seen.accountId !== payer.id)) return { kind: "missing" }
  if (link && !sameAsk(seen.ask as BillAsk, link.ask)) return { kind: "missing" }
  const p = await price(db, seen.ask as BillAsk, now)
  if ("kind" in p) return p
  if (link?.expectName && !sameName(p.verifiedName, link.expectName)) {
    return { kind: "condition", id: "name-changed", values: {} }
  }
  if (p.usd !== seen.usd) {
    const [fresh] = await db
      .insert(quote)
      .values(rowFrom(p, newId("pv"), payer.id, now))
      .returning()
    if (!fresh) throw new Error("preview not saved")
    return { kind: "price-moved", preview: previewOf(fresh, now) }
  }

  const id = newId("q")
  const recipient = recipientHash(p.ask.serviceId, p.ask.number, payer.recipientSalt)
  const order: Order = {
    payer: payer.address,
    amount: p.usd,
    payBy: link ? link.payBy : Math.floor((now + ttlMs) / 1000),
    deliverWindow: p.deliverWindowS,
    recipientHash: recipient,
    billHash: billHash({
      recipientHash: recipient,
      verifiedName: p.verifiedName,
      plan: p.ask.plan ?? p.ask.variant ?? null,
      quantity: p.bill.quantity,
      kobo: p.bill.kobo,
      quoteId: id,
    }),
    linkId: link ? link.linkId : zeroHash,
    salt: BigInt(random32()),
  }
  const quoteSig = await privateKeyToAccount(env.key("QUOTER")).signTypedData(orderTypedData(order))
  const orderId = hashOrder(order)
  const [row] = await db
    .insert(quote)
    .values({
      ...rowFrom(p, id, payer.id, now),
      expiresAt: new Date(order.payBy * 1000),
      order: { ...order, amount: order.amount.toString(), salt: order.salt.toString() },
      orderId,
      quoteSig,
      previewId,
    })
    .returning()
  if (!row) throw new Error("quote not saved")
  return { kind: "signed", quote: { row, order, quoteSig, orderId, priced: p } }
}

/** The order as stored on a signed quote. */
export function storedOrder(row: QuoteRow): Order | null {
  const o = row.order as (Omit<Order, "amount" | "salt"> & { amount: string; salt: string }) | null
  return o ? { ...o, amount: BigInt(o.amount), salt: BigInt(o.salt) } : null
}
