/**
 * AI apps' allowances (acceptance/S05.md D-S05-3 to D-S05-10, D-S05-14). `/connect` turns a sign-in into a grant and
 * the sentence into one operation the person signs with Face ID: the token approval and `Allowances.approve(a)`, with
 * this grant's agent key as the bill key and, when chosen, a card of its own. The code goes back to the app only once
 * the allowance is mined and read back on chain. Change replaces it in one operation; Stop on the web is the account's
 * own `revoke`; Stop in the chat is the agent key's `revokeAsSpender`, sent by the worker.
 */
import type {
  AccountRefusalView,
  AgentAllowanceView,
  AgentGrantAnswer,
  AgentGrantView,
  AgentRefusalView,
  AllowancePreparedAnswer,
  AllowanceSubmitAnswer,
  AllowanceTermsRequest,
  AssertionJSON,
  ConnectView,
} from "@uchi/api"
import {
  type Allowance,
  addresses,
  allowanceIdOf,
  allowancesAbi,
  billsRootOf,
  challengeFromHash,
  encodePasskeySignature,
  fromBrowserAssertion,
  type RpcUserOp,
  recipientHash,
  revokeTypedData,
  verifyPasskeySignature,
} from "@uchi/chain"
import { AGENT_MAX_BILLS, AGENT_MAX_DAYS, PASSKEY_TIMEOUT_MS, SHOP_KINDS } from "@uchi/config"
import { type ConditionId, formatUsd, shopKindsBits } from "@uchi/core"
import {
  type AllowedBill,
  agentAllowance,
  agentPay,
  agentRefusal,
  card,
  type Db,
  oauthGrant,
  oauthRequest,
  payment,
  quote,
  savedBill,
  userOp,
} from "@uchi/db"
import { localeTag, t } from "@uchi/i18n"
import { createCard } from "@uchi/issuers"
import { and, desc, eq, gt, inArray, isNull, lt, ne, sql } from "drizzle-orm"
import { erc20Abi, type Hex, zeroAddress } from "viem"
import type { z } from "zod"
import { agentKeyAccount, agentKeyAddress } from "./agent-keys.ts"
import { passkeysOf, type Viewer } from "./auth.ts"
import { cardKeyAddress } from "./card-keys.ts"
import {
  availableOf,
  CARD_PERIODS,
  cardView,
  closeAtIssuer,
  dropStaleCards,
  giveUpOnCard,
  issuer,
  moveCard,
  openAtIssuer,
  purchaseViews,
} from "./cards.ts"
import {
  BundlerError,
  bundler,
  getUserOpReceipt,
  hasCode,
  headBlock,
  publicClient,
} from "./chain.ts"
import { newId, random32 } from "./crypto.ts"
import { env, need } from "./env.ts"
import { enqueue, QUEUES } from "./jobs.ts"
import { LaneBusy, Refused, send } from "./lanes.ts"
import { notify, topics } from "./notify.ts"
import {
  bindRequest,
  clientNames,
  issueCode,
  pendingRequest,
  type RequestRow,
  resolveClient,
  revokeGrantTokens,
} from "./oauth.ts"
import { buildOperation, dropStaleOperations } from "./pay.ts"
import { privatePayment } from "./payments.ts"

export type GrantRow = typeof oauthGrant.$inferSelect
export type AllowanceRow = typeof agentAllowance.$inferSelect
type CardRow = typeof card.$inferSelect

type Condition = { kind: "condition"; id: ConditionId; values: Record<string, string> }
const condition = (id: ConditionId, values: Record<string, string | number> = {}): Condition => ({
  kind: "condition",
  id,
  values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)])),
})

const DAY_MS = 86_400_000
/** Lagos has no daylight saving: its day starts at 23:00 UTC. */
export const lagosDay = (now = Date.now()) => new Date(now + 3_600_000).toISOString().slice(0, 10)
const shortDate = (d: Date | number) =>
  new Date(d).toLocaleDateString(localeTag(), {
    day: "numeric",
    month: "short",
    timeZone: "Africa/Lagos",
  })

const PERIOD_NAME: Record<number, AgentAllowanceView["period"]> = {
  86400: "day",
  604800: "week",
  2592000: "30d",
}
const kindsOf = (bits: number) => [0, 1, 2, 3, 4].filter((k) => ((bits >> k) & 1) === 1)

// ------------------------------------------------------------------ reading the chain

type ChainAllowance = {
  account: Hex
  start: number
  end: number
  spender: Hex
  revoked: boolean
  cardKey: Hex
  lifetimeCap: bigint
  spentLifetime: bigint
}

export async function chainAllowance(id: string): Promise<ChainAllowance | null> {
  const r = (await publicClient().readContract({
    address: addresses.allowances,
    abi: allowancesAbi,
    functionName: "allowances",
    args: [id as Hex],
  })) as readonly unknown[]
  if ((r[0] as string) === zeroAddress) return null
  return {
    account: r[0] as Hex,
    start: Number(r[1]),
    end: Number(r[2]),
    spender: r[3] as Hex,
    revoked: r[5] as boolean,
    cardKey: r[6] as Hex,
    lifetimeCap: r[9] as bigint,
    spentLifetime: r[10] as bigint,
  }
}

const requiredApproval = (account: Hex) =>
  publicClient().readContract({
    address: addresses.allowances,
    abi: allowancesAbi,
    functionName: "requiredApproval",
    args: [account],
  }) as Promise<bigint>

// ------------------------------------------------------------------ connections

async function ownGrant(db: Db, accountId: string, grantId: string): Promise<GrantRow | null> {
  if (!/^[0-9a-f-]{36}$/.test(grantId)) return null
  const [g] = await db
    .select()
    .from(oauthGrant)
    .where(and(eq(oauthGrant.id, grantId), eq(oauthGrant.accountId, accountId)))
  return g ?? null
}

export async function liveAllowance(db: Db, grantId: string): Promise<AllowanceRow | null> {
  const [a] = await db
    .select()
    .from(agentAllowance)
    .where(
      and(
        eq(agentAllowance.grantId, grantId),
        inArray(agentAllowance.state, ["active", "stopping"]),
      ),
    )
    .orderBy(desc(agentAllowance.createdAt))
    .limit(1)
  return a ?? null
}

/** The grant a sign-in continues: the one already written on it, this app's live one for this account, or a new one. */
async function grantForRequest(
  db: Db,
  viewer: Viewer,
  request: RequestRow,
  scopes: string[],
): Promise<GrantRow> {
  if (request.grantId) {
    const g = await ownGrant(db, viewer.accountId, request.grantId)
    if (g && !g.revokedAt) return g
  }
  const [same] = await db
    .select()
    .from(oauthGrant)
    .where(
      and(
        eq(oauthGrant.accountId, viewer.accountId),
        eq(oauthGrant.clientId, request.clientId),
        isNull(oauthGrant.revokedAt),
      ),
    )
    .orderBy(desc(oauthGrant.createdAt))
    .limit(1)
  const g = same ?? (await newGrant(db, viewer, request, scopes))
  await db.update(oauthRequest).set({ grantId: g.id }).where(eq(oauthRequest.id, request.id))
  return g
}

async function newGrant(
  db: Db,
  viewer: Viewer,
  request: RequestRow,
  scopes: string[],
): Promise<GrantRow> {
  const client = await resolveClient(db, request.clientId)
  const names = client
    ? clientNames(client)
    : {
        appName: request.clientLabel.replace(/ \(.*\)$/, ""),
        label: request.clientLabel,
        verified: request.verified,
      }
  const [{ n: keyIndex }] = (await db.execute(
    sql`select nextval(pg_get_serial_sequence('app.oauth_grant', 'key_index'))::int as n`,
  )) as unknown as [{ n: number }]
  const [g] = await db
    .insert(oauthGrant)
    .values({
      accountId: viewer.accountId,
      clientId: request.clientId,
      clientLabel: names.label,
      appName: names.appName,
      verified: names.verified,
      scopes,
      resource: request.resource,
      keyIndex,
      agentKey: agentKeyAddress(keyIndex),
    })
    .returning()
  if (!g) throw new Error("grant not saved")
  return g
}

/** What /connect draws for a sign-in request or a connection being changed. */
export async function connectView(
  db: Db,
  viewer: Viewer | null,
  target: { requestId?: string | undefined; grantId?: string | undefined },
): Promise<ConnectView | null> {
  const request = target.requestId ? await pendingRequest(db, target.requestId) : null
  if (target.requestId && !request) return null
  if (request?.accountId && viewer && request.accountId !== viewer.accountId) return null
  let names: { appName: string; label: string; verified: boolean } | null = null
  if (request) {
    const client = await resolveClient(db, request.clientId)
    names = client
      ? clientNames(client)
      : { appName: request.clientLabel, label: request.clientLabel, verified: request.verified }
  }
  let grant: GrantRow | null = null
  if (viewer && target.grantId) {
    grant = await ownGrant(db, viewer.accountId, target.grantId)
    if (!grant || grant.revokedAt) return null
  } else if (viewer && request) {
    const [same] = await db
      .select()
      .from(oauthGrant)
      .where(
        and(
          eq(oauthGrant.accountId, viewer.accountId),
          eq(oauthGrant.clientId, request.clientId),
          isNull(oauthGrant.revokedAt),
        ),
      )
      .orderBy(desc(oauthGrant.createdAt))
      .limit(1)
    grant = same ?? null
  }
  const bills = viewer
    ? await db
        .select()
        .from(savedBill)
        .where(eq(savedBill.accountId, viewer.accountId))
        .orderBy(desc(savedBill.createdAt))
    : []
  return {
    request:
      request && names
        ? {
            id: request.id,
            appName: names.appName,
            label: names.label,
            verified: names.verified,
            expiresAt: request.expiresAt.toISOString(),
          }
        : null,
    grant: grant ? await grantView(db, grant) : null,
    bills: bills.map((b) => ({
      id: b.id,
      label: b.label,
      kind: b.kind,
      serviceId: b.serviceId,
      numberLast4: b.number.slice(-4),
      verifiedName: b.verifiedName,
    })),
  }
}

/** Before the code: the allowance on chain names this account and this grant's agent key, and is live (Codex #2). */
async function allowedOnChain(grant: GrantRow, row: AllowanceRow, viewer: Viewer) {
  const a = await chainAllowance(row.allowanceId).catch(() => null)
  return (
    !!a &&
    !a.revoked &&
    a.account.toLowerCase() === viewer.address.toLowerCase() &&
    a.spender.toLowerCase() === grant.agentKey.toLowerCase()
  )
}

/** Read only, no paying: a grant that can read, and the code at once (nothing on chain). */
export async function connectReadOnly(
  db: Db,
  viewer: Viewer,
  requestId: string,
): Promise<{ redirect: string } | Condition> {
  const request = await pendingRequest(db, requestId)
  if (!request || !(await bindRequest(db, requestId, viewer.accountId)))
    return condition("connect-expired")
  const g = await grantForRequest(db, viewer, request, ["read"])
  // a connection whose allowance is live keeps paying (the page offers Keep or Change, not this)
  if (await liveAllowance(db, g.id)) return condition("connect-expired")
  if (g.scopes.join(" ") !== "read")
    await db
      .update(oauthGrant)
      .set({ scopes: ["read"] })
      .where(eq(oauthGrant.id, g.id))
  const redirect = await issueCode(db, requestId, viewer.accountId, g.id, ["read"])
  return redirect ? { redirect } : condition("connect-expired")
}

/** Keep it: the app already has a live allowance here; the sign-in continues it. */
export async function connectKeep(
  db: Db,
  viewer: Viewer,
  requestId: string,
): Promise<{ redirect: string } | Condition> {
  const request = await pendingRequest(db, requestId)
  if (!request || !(await bindRequest(db, requestId, viewer.accountId)))
    return condition("connect-expired")
  const g = await grantForRequest(db, viewer, request, ["read"])
  const live = await liveAllowance(db, g.id)
  if (!live || live.state !== "active" || !(await allowedOnChain(g, live, viewer)))
    return condition("connect-expired")
  const redirect = await issueCode(db, requestId, viewer.accountId, g.id, g.scopes)
  return redirect ? { redirect } : condition("connect-expired")
}

// ------------------------------------------------------------------ Allow, Change

/** Signing rows whose operation was never signed (or was dropped): failed, and a card made for them closed. */
export async function dropStaleAllowances(db: Db, accountId?: string): Promise<void> {
  const cutoff = new Date(Date.now() - PASSKEY_TIMEOUT_MS * 2)
  const stale = await db
    .select({ id: agentAllowance.id })
    .from(agentAllowance)
    .where(
      and(
        eq(agentAllowance.state, "signing"),
        lt(agentAllowance.createdAt, cutoff),
        ...(accountId ? [eq(agentAllowance.accountId, accountId)] : []),
      ),
    )
  for (const s of stale) {
    const [live] = await db
      .select({ hash: userOp.hash })
      .from(userOp)
      .where(
        and(eq(userOp.agentAllowanceId, s.id), inArray(userOp.status, ["sending", "included"])),
      )
    if (!live) await failAllowance(db, s.id)
  }
}

async function failAllowance(db: Db, id: string) {
  const [row] = await db
    .update(agentAllowance)
    .set({ state: "failed" })
    .where(and(eq(agentAllowance.id, id), eq(agentAllowance.state, "signing")))
    .returning()
  if (!row?.cardId) return
  const [c] = await db.select().from(card).where(eq(card.id, row.cardId))
  // a card made for this allowance only (Change may keep the previous one)
  if (c && c.state === "signing") await giveUpOnCard(db, c.id, c.issuerToken)
}

/** A card of the AI app's own, made at the issuer paused: opened once its allowance is mined (the S03 path). */
async function makeAgentCard(
  db: Db,
  viewer: Viewer,
  grant: GrantRow,
  terms: {
    cap: bigint
    most: bigint
    period: number
    startsAt: Date
    endsAt: Date
    shopKinds: number
  },
): Promise<CardRow | Condition> {
  const id = newId("card")
  const [{ n: keyIndex }] = (await db.execute(
    sql`select nextval(pg_get_serial_sequence('app.card', 'key_index'))::int as n`,
  )) as unknown as [{ n: number }]
  const cardKey = cardKeyAddress(need("CARD_KEYS_XPUB"), keyIndex)
  let made: Awaited<ReturnType<typeof createCard>>
  try {
    made = await createCard(issuer(), {
      memo: `Uchi · ${grant.appName}`.slice(0, 60),
      state: "PAUSED",
      single: false,
      tags: { card: id, grant: grant.id },
    })
  } catch (e) {
    console.error("issuer create", e instanceof Error ? e.message : e)
    return condition("issuer-down")
  }
  const [c] = await db
    .insert(card)
    .values({
      id,
      accountId: viewer.accountId,
      state: "signing",
      name: grant.appName.slice(0, 24),
      keyIndex,
      cardKey,
      capPerPeriod: terms.cap,
      maxPerSpend: terms.most,
      period: terms.period,
      startsAt: terms.startsAt,
      endsAt: terms.endsAt,
      shopKinds: terms.shopKinds,
      agentGrantId: grant.id,
      issuerToken: made.token,
      last4: made.last_four,
      expMonth: made.exp_month,
      expYear: made.exp_year,
    })
    .returning()
  if (!c) throw new Error("card not saved")
  return c
}

/**
 * Allow (or Change): the sentence becomes one operation. For a sign-in, the grant is written on the request; for an
 * existing connection, its live allowance is revoked in the same operation and the approval re-set to what every
 * live allowance can still spend (Codex #10).
 */
export async function prepareAllowance(
  db: Db,
  viewer: Viewer,
  target: { requestId?: string | undefined; grantId?: string | undefined },
  terms: AllowanceTermsRequest,
): Promise<AllowancePreparedAnswer> {
  await dropStaleOperations(db, viewer.accountId)
  await dropStaleCards(db, viewer.accountId)
  await dropStaleAllowances(db, viewer.accountId)
  const keys = await passkeysOf(db, viewer.accountId)
  const key = keys[0]
  if (!key) return condition("session-expired")

  let grant: GrantRow | null = null
  if (target.requestId) {
    const request = await pendingRequest(db, target.requestId)
    if (!request || !(await bindRequest(db, request.id, viewer.accountId)))
      return condition("connect-expired")
    grant = await grantForRequest(db, viewer, request, ["read"])
  } else if (target.grantId) {
    grant = await ownGrant(db, viewer.accountId, target.grantId)
  }
  if (!grant || grant.revokedAt) return condition("connect-expired")

  const now = Date.now()
  const cap = BigInt(terms.cap)
  const most = terms.most ? BigInt(terms.most) : cap
  const endsAt = new Date(terms.endsAt)
  const days = (endsAt.getTime() - now) / DAY_MS
  const kindsOk = !terms.card || terms.card.shopKinds.every((k) => k <= SHOP_KINDS.everythingElse)
  if (cap <= 0n || most <= 0n || most > cap || days < 1 || days > AGENT_MAX_DAYS + 1 || !kindsOk)
    return condition("card-terms")

  // the bills: the account's own, each hashed exactly as its quotes hash it (Codex #4)
  const chosen = [...new Set(terms.bills)]
  const rows = await db
    .select()
    .from(savedBill)
    .where(and(eq(savedBill.accountId, viewer.accountId), inArray(savedBill.id, chosen)))
  if (rows.length !== chosen.length || rows.length === 0 || rows.length > AGENT_MAX_BILLS)
    return condition("card-terms")
  const bills: AllowedBill[] = rows.map((b) => ({
    savedBillId: b.id,
    label: b.label,
    serviceId: b.serviceId,
    kind: b.kind,
    numberLast4: b.number.slice(-4),
    verifiedName: b.verifiedName,
    recipientHash: recipientHash(b.serviceId, b.number, viewer.recipientSalt),
  }))
  const billsRoot = billsRootOf(bills.map((b) => b.recipientHash as Hex))

  const live = await liveAllowance(db, grant.id)
  if (live?.state === "stopping") return condition("another-tab")
  const [oldCard] = live?.cardId ? await db.select().from(card).where(eq(card.id, live.cardId)) : []
  const keptCard =
    terms.card && oldCard && ["ready", "frozen"].includes(oldCard.state) ? oldCard : null

  const nowS = Number((await publicClient().getBlock({ blockTag: "latest" })).timestamp)
  const period = CARD_PERIODS[terms.period]
  const end = Math.floor(endsAt.getTime() / 1000)
  const periods = Math.max(1, Math.ceil((end - nowS) / period))
  const shopBits = terms.card ? shopKindsBits(terms.card.shopKinds) : 0
  let cardRow: CardRow | null = keptCard
  if (terms.card && !keptCard) {
    const made = await makeAgentCard(db, viewer, grant, {
      cap,
      most,
      period,
      startsAt: new Date((nowS - 5) * 1000),
      endsAt: new Date(end * 1000),
      shopKinds: shopBits,
    })
    if ("kind" in made) return made
    cardRow = made
  }
  const a: Allowance = {
    account: viewer.address,
    spender: grant.agentKey as Hex,
    cardKey: (cardRow?.cardKey as Hex | undefined) ?? zeroAddress,
    capPerPeriod: cap,
    maxPerSpend: most,
    // money that comes back returns to its period, never to the lifetime: one period more leaves room for it
    lifetimeCap: cap * BigInt(periods + 1),
    period,
    start: nowS - 5,
    end,
    billsRoot,
    shopKinds: BigInt(shopBits),
    salt: BigInt(random32()),
  }
  const chainId = allowanceIdOf(a)

  const [required, old] = await Promise.all([
    requiredApproval(viewer.address),
    live ? chainAllowance(live.allowanceId) : Promise.resolve(null),
  ])
  // what revoking the old one takes out of the required approval: its lifetime not yet spent
  const revokeOld = !!old && !old.revoked
  const oldLeft = revokeOld && old ? old.lifetimeCap - old.spentLifetime : 0n
  const deployed = await hasCode(viewer.address)
  const { op, hash } = await buildOperation(
    viewer.address,
    { qx: key.qx as Hex, qy: key.qy as Hex },
    [
      ...(revokeOld && live
        ? [
            {
              to: addresses.allowances,
              abi: allowancesAbi,
              functionName: "revoke",
              args: [live.allowanceId as Hex],
            },
          ]
        : []),
      {
        to: addresses.tusd8,
        abi: erc20Abi,
        functionName: "approve",
        args: [addresses.allowances, required - oldLeft + a.lifetimeCap],
      },
      { to: addresses.allowances, abi: allowancesAbi, functionName: "approve", args: [a] },
    ],
    // a new account made inline on /connect is deployed in the same operation (Codex #3)
    deployed ? null : { qx: key.qx as Hex, qy: key.qy as Hex, salt: BigInt(key.factorySalt) },
  )

  const rowId = newId("al")
  try {
    await db.transaction(async (tx) => {
      await tx.insert(agentAllowance).values({
        id: rowId,
        grantId: grant.id,
        accountId: viewer.accountId,
        state: "signing",
        allowanceId: chainId,
        capPerPeriod: a.capPerPeriod,
        maxPerSpend: a.maxPerSpend,
        lifetimeCap: a.lifetimeCap,
        period: a.period,
        startsAt: new Date(a.start * 1000),
        endsAt: new Date(a.end * 1000),
        bills,
        billsRoot,
        shopKinds: shopBits,
        cardId: cardRow?.id ?? null,
        previousId: live?.id ?? null,
      })
      // a card made now names this allowance at once; a card kept through a Change moves only once it is mined
      if (cardRow && cardRow !== keptCard)
        await tx.update(card).set({ allowanceId: chainId }).where(eq(card.id, cardRow.id))
      await tx.insert(userOp).values({
        hash,
        accountId: viewer.accountId,
        agentAllowanceId: rowId,
        op,
        purpose: live ? "agent-change" : "agent-grant",
      })
    })
  } catch (e) {
    const code = String(
      (e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code,
    )
    if (cardRow && cardRow !== keptCard) await giveUpOnCard(db, cardRow.id, cardRow.issuerToken)
    if (code === "23505") return condition("another-tab")
    throw e
  }
  return {
    kind: "ready",
    allowanceId: rowId,
    userOpHash: hash,
    challenge: challengeFromHash(hash),
    credentialIds: keys.map((k) => k.credentialId),
    rpId: env.rpId(),
    expiresAt: new Date(Date.now() + PASSKEY_TIMEOUT_MS).toISOString(),
  }
}

/** Stop or Disconnect on the web: one Face ID, the account's own `revoke`. */
export async function prepareStopAllowance(
  db: Db,
  viewer: Viewer,
  grantId: string,
): Promise<AllowancePreparedAnswer | { kind: "nothing-live" }> {
  await dropStaleOperations(db, viewer.accountId)
  const grant = await ownGrant(db, viewer.accountId, grantId)
  if (!grant) return condition("connect-expired")
  const live = await liveAllowance(db, grant.id)
  if (!live || live.state !== "active") return { kind: "nothing-live" }
  const keys = await passkeysOf(db, viewer.accountId)
  const key = keys[0]
  if (!key) return condition("session-expired")
  const onChain = await chainAllowance(live.allowanceId)
  if (!onChain || onChain.revoked) {
    await markStopped(db, live, "web", null)
    return { kind: "nothing-live" }
  }
  const { op, hash } = await buildOperation(
    viewer.address,
    { qx: key.qx as Hex, qy: key.qy as Hex },
    [
      {
        to: addresses.allowances,
        abi: allowancesAbi,
        functionName: "revoke",
        args: [live.allowanceId as Hex],
      },
    ],
    null,
  )
  try {
    await db.insert(userOp).values({
      hash,
      accountId: viewer.accountId,
      agentAllowanceId: live.id,
      op,
      purpose: "agent-stop",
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
    allowanceId: live.id,
    userOpHash: hash,
    challenge: challengeFromHash(hash),
    credentialIds: keys.map((k) => k.credentialId),
    rpId: env.rpId(),
    expiresAt: new Date(Date.now() + PASSKEY_TIMEOUT_MS).toISOString(),
  }
}

/** Face ID was closed: the waiting operation is dropped; a new allowance fails and a card made for it closes. */
export async function cancelAllowanceOperation(
  db: Db,
  viewer: Viewer,
  allowanceRowId: string,
): Promise<boolean> {
  const dropped = await db
    .update(userOp)
    .set({ status: "abandoned", endedAt: new Date() })
    .where(
      and(
        eq(userOp.agentAllowanceId, allowanceRowId),
        eq(userOp.accountId, viewer.accountId),
        eq(userOp.status, "prepared"),
      ),
    )
    .returning({ purpose: userOp.purpose })
  if (dropped.length === 0) return false
  if (dropped.some((d) => d.purpose === "agent-grant" || d.purpose === "agent-change"))
    await failAllowance(db, allowanceRowId)
  return true
}

/**
 * The signed operation: checked off chain, sent, followed for up to 20 s. Once mined, a sign-in gets its code; an
 * operation still on its way is finished by the sweep and the page asks again (`finishAllowance`).
 */
export async function submitAllowance(
  db: Db,
  viewer: Viewer,
  allowanceRowId: string,
  assertion: z.infer<typeof AssertionJSON>,
  opts: { requestId?: string | undefined; disconnect?: boolean | undefined },
): Promise<AllowanceSubmitAnswer> {
  const [row] = await db
    .select()
    .from(userOp)
    .where(and(eq(userOp.agentAllowanceId, allowanceRowId), eq(userOp.accountId, viewer.accountId)))
    .orderBy(desc(userOp.createdAt))
    .limit(1)
  if (!row) return { kind: "refused", reason: "not-prepared" }
  if (row.status === "prepared") {
    const keys = await passkeysOf(db, viewer.accountId)
    const key = keys.find((k) => k.credentialId === assertion.id)
    if (!key) return { kind: "refused", reason: "signature" }
    const a = fromBrowserAssertion(assertion.response)
    const hash = row.hash as Hex
    const pub = { qx: key.qx as Hex, qy: key.qy as Hex }
    if (!verifyPasskeySignature(pub, hash, a, { origin: env.appOrigin() }))
      return { kind: "refused", reason: "signature" }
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
      .returning({ hash: userOp.hash })
    if (claimed) {
      if (row.purpose === "agent-stop")
        await db
          .update(agentAllowance)
          .set({ state: "stopping", stoppedBy: opts.disconnect ? "disconnect" : "web" })
          .where(and(eq(agentAllowance.id, allowanceRowId), eq(agentAllowance.state, "active")))
      try {
        await bundler<Hex>("eth_sendUserOperation", [op, addresses.entryPoint])
      } catch (e) {
        if (e instanceof BundlerError) {
          await settleAgentOperation(db, hash, { success: false, txHash: "" })
          console.error(`bundler refused allowance op ${hash}: ${e.message}`)
          return { kind: "refused", reason: "bundler" }
        }
        // a network failure: the sweep follows the operation
      }
      const deadline = Date.now() + 20_000
      while (Date.now() < deadline) {
        const r = await getUserOpReceipt(hash).catch(() => null)
        if (r) {
          await settleAgentOperation(db, hash, {
            success: r.success,
            txHash: r.receipt.transactionHash,
          })
          break
        }
        await new Promise((res) => setTimeout(res, 1_000))
      }
    }
  }
  return finishAllowance(db, viewer, allowanceRowId, opts.requestId)
}

/** Where an allowance's operation stands; once allowed and read back on chain, a waiting app gets its code. */
export async function finishAllowance(
  db: Db,
  viewer: Viewer,
  allowanceRowId: string,
  requestId?: string,
): Promise<AllowanceSubmitAnswer> {
  const [row] = await db
    .select()
    .from(agentAllowance)
    .where(
      and(eq(agentAllowance.id, allowanceRowId), eq(agentAllowance.accountId, viewer.accountId)),
    )
  if (!row) return { kind: "refused", reason: "not-prepared" }
  const [op] = await db
    .select({ status: userOp.status, purpose: userOp.purpose })
    .from(userOp)
    .where(eq(userOp.agentAllowanceId, allowanceRowId))
    .orderBy(desc(userOp.createdAt))
    .limit(1)
  if (op?.purpose === "agent-stop") {
    if (row.state === "stopped") return { kind: "allowed", redirect: null, grantId: row.grantId }
    return op.status === "failed" ? { kind: "failed" } : { kind: "sent", allowanceId: row.id }
  }
  if (row.state === "failed") return { kind: "failed" }
  if (row.state !== "active") return { kind: "sent", allowanceId: row.id }
  let redirect: string | null = null
  if (requestId) {
    const request = await pendingRequest(db, requestId)
    const [grant] = await db.select().from(oauthGrant).where(eq(oauthGrant.id, row.grantId))
    if (
      request &&
      grant &&
      request.grantId === grant.id &&
      request.accountId === viewer.accountId &&
      (await allowedOnChain(grant, row, viewer))
    ) {
      redirect = await issueCode(db, requestId, viewer.accountId, grant.id, grant.scopes)
    }
  }
  return { kind: "allowed", redirect, grantId: row.grantId }
}

async function markStopped(
  db: Db,
  row: AllowanceRow,
  by: NonNullable<AllowanceRow["stoppedBy"]>,
  txHash: string | null,
) {
  await db
    .update(agentAllowance)
    .set({
      state: "stopped",
      stoppedBy: row.stoppedBy ?? by,
      revokeTx: txHash,
      stoppedAt: new Date(),
    })
    .where(eq(agentAllowance.id, row.id))
  // payments the app queued and nobody sent yet end with it
  await db
    .update(agentPay)
    .set({ state: "failed", error: "allowance-stopped", endedAt: new Date() })
    .where(and(eq(agentPay.agentAllowanceId, row.id), eq(agentPay.state, "queued")))
  if (row.cardId) await stopAgentCard(db, row.cardId, txHash)
  await notify(db, topics.account(row.accountId)).catch(() => undefined)
}

async function stopAgentCard(db: Db, cardId: string, txHash: string | null) {
  const [c] = await db.select().from(card).where(eq(card.id, cardId))
  if (!c) return
  if (c.state === "signing" || c.state === "making") return giveUpOnCard(db, c.id, c.issuerToken)
  if (c.state !== "ready" && c.state !== "frozen" && c.state !== "stopping") return
  await moveCard(db, c.id, "stopping", txHash ? { revokeTx: txHash } : {})
  await closeAtIssuer(db, c.id)
}

/** An allowance operation's outcome (from the page's wait or the sweep). */
export async function settleAgentOperation(
  db: Db,
  hash: string,
  outcome: { success: boolean; txHash: string },
): Promise<void> {
  const [row] = await db
    .select({ op: userOp, a: agentAllowance })
    .from(userOp)
    .innerJoin(agentAllowance, eq(agentAllowance.id, userOp.agentAllowanceId))
    .where(eq(userOp.hash, hash))
  if (!row || row.op.status === "included" || row.op.status === "failed") return
  await db
    .update(userOp)
    .set({
      status: outcome.success ? "included" : "failed",
      success: outcome.success,
      txHash: outcome.txHash || null,
      endedAt: new Date(),
    })
    .where(eq(userOp.hash, hash))
  const a = row.a
  try {
    switch (row.op.purpose) {
      case "agent-grant":
      case "agent-change": {
        if (!outcome.success) return failAllowance(db, a.id)
        const previous = a.previousId
          ? (await db.select().from(agentAllowance).where(eq(agentAllowance.id, a.previousId)))[0]
          : undefined
        await db.transaction(async (tx) => {
          await tx
            .update(agentAllowance)
            .set({ state: "active", approveTx: outcome.txHash })
            .where(eq(agentAllowance.id, a.id))
          if (previous && previous.state !== "stopped")
            await tx
              .update(agentAllowance)
              .set({
                state: "replaced",
                stoppedBy: "change",
                revokeTx: outcome.txHash,
                stoppedAt: new Date(),
              })
              .where(eq(agentAllowance.id, previous.id))
          // an allowance lets the app pay and stop; the grant's scopes say so from now
          await tx
            .update(oauthGrant)
            .set({ scopes: ["read", "pay", "stop"] })
            .where(eq(oauthGrant.id, a.grantId))
        })
        if (a.cardId) {
          const [c] = await db.select().from(card).where(eq(card.id, a.cardId))
          if (c?.state === "signing") {
            await moveCard(db, c.id, "making", { approveTx: outcome.txHash })
            await openAtIssuer(db, c.id)
          } else if (c) {
            // the card kept through a Change follows its new allowance (the gateway reads `card.allowanceId`)
            await db
              .update(card)
              .set({
                allowanceId: a.allowanceId,
                capPerPeriod: a.capPerPeriod,
                maxPerSpend: a.maxPerSpend,
                period: a.period,
                shopKinds: a.shopKinds,
                startsAt: a.startsAt,
                approveTx: outcome.txHash,
                updatedAt: new Date(),
              })
              .where(eq(card.id, c.id))
          }
        }
        // a card the old allowance had and the new one doesn't closes
        if (previous?.cardId && previous.cardId !== a.cardId)
          await stopAgentCard(db, previous.cardId, outcome.txHash)
        return
      }
      case "agent-stop": {
        if (!outcome.success) {
          await db
            .update(agentAllowance)
            .set({ state: "active", stoppedBy: null })
            .where(and(eq(agentAllowance.id, a.id), eq(agentAllowance.state, "stopping")))
          return
        }
        const [fresh] = await db.select().from(agentAllowance).where(eq(agentAllowance.id, a.id))
        if (fresh) await markStopped(db, fresh, "web", outcome.txHash)
        if (fresh?.stoppedBy === "disconnect") await endGrant(db, a.grantId, "disconnect")
        return
      }
      default:
        return
    }
  } finally {
    await notify(db, topics.account(a.accountId)).catch(() => undefined)
  }
}

/** Disconnect with nothing live on chain: the sign-in ends at once. */
export async function disconnectGrant(db: Db, viewer: Viewer, grantId: string): Promise<boolean> {
  const grant = await ownGrant(db, viewer.accountId, grantId)
  if (!grant) return false
  const live = await liveAllowance(db, grant.id)
  if (live?.state === "active") return false
  await endGrant(db, grant.id, "disconnect")
  return true
}

// ------------------------------------------------------------------ Stop from the chat (the worker sends it)

/**
 * Stop on the chat card (scope `stop`, no Face ID): the worker signs `RevokeAsSpender` with the agent key and relays
 * it. Already stopping or stopped answers the same row.
 */
export async function stopFromChat(
  db: Db,
  grantId: string,
  by: "chat" | "disconnect" = "chat",
): Promise<AllowanceRow | null> {
  const live = await liveAllowance(db, grantId)
  if (!live) return null
  if (live.state === "active") {
    await db
      .update(agentAllowance)
      .set({ state: "stopping", stoppedBy: by })
      .where(and(eq(agentAllowance.id, live.id), eq(agentAllowance.state, "active")))
  }
  await enqueue(
    QUEUES.relay,
    { kind: "agent-stop", id: live.id },
    { singletonKey: `stop:${live.id}` },
  )
  const [now] = await db.select().from(agentAllowance).where(eq(agentAllowance.id, live.id))
  return now ?? live
}

/** A sign-in that leaked (a code or refresh token used twice) or Disconnect: tokens end and the allowance stops. */
export async function endGrant(db: Db, grantId: string, by: "chat" | "disconnect" = "disconnect") {
  await revokeGrantTokens(db, grantId)
  await db
    .update(agentPay)
    .set({ state: "failed", error: "grant-ended", endedAt: new Date() })
    .where(
      and(
        eq(agentPay.state, "queued"),
        inArray(
          agentPay.agentAllowanceId,
          db
            .select({ id: agentAllowance.id })
            .from(agentAllowance)
            .where(eq(agentAllowance.grantId, grantId)),
        ),
      ),
    )
  const live = await liveAllowance(db, grantId)
  if (live?.state === "active") await stopFromChat(db, grantId, by)
}

/** The worker: the agent key revokes its own allowance on the relayer lane; the card closes after. */
export async function agentStopWork(db: Db, rowId: string): Promise<void> {
  const [row] = await db
    .select({ a: agentAllowance, g: oauthGrant })
    .from(agentAllowance)
    .innerJoin(oauthGrant, eq(oauthGrant.id, agentAllowance.grantId))
    .where(eq(agentAllowance.id, rowId))
  if (!row || row.a.state !== "stopping") return
  const onChain = await chainAllowance(row.a.allowanceId)
  if (!onChain || onChain.revoked) return markStopped(db, row.a, "chat", null)
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 600)
  const sig = await agentKeyAccount(row.g.keyIndex).signTypedData(
    revokeTypedData(row.a.allowanceId as Hex, deadline),
  )
  try {
    const sent = await send(
      db,
      "relayer",
      {
        to: addresses.allowances,
        abi: allowancesAbi,
        functionName: "revokeAsSpender",
        args: [row.a.allowanceId as Hex, deadline, sig],
      },
      { purpose: "agent-stop", subject: rowId },
    )
    if (sent.status === "mined") return markStopped(db, row.a, "chat", sent.hash)
  } catch (e) {
    if (e instanceof LaneBusy) throw e
    if (!(e instanceof Refused)) throw e
  }
  // refused or failed: the chain decides (someone else may have revoked it first)
  const after = await chainAllowance(row.a.allowanceId)
  if (after?.revoked) return markStopped(db, row.a, "chat", null)
  throw new Error(`agent stop ${rowId} not mined`)
}

// ------------------------------------------------------------------ refusals in words

/** A contract error as the graph's condition and its numbers (flows/allowance.md § Refused). */
export function refusalCondition(
  errorName: string,
  args: readonly string[],
  appName: string,
): { condition: AgentRefusalView["condition"]; values: Record<string, string> } {
  const usd = (i: number) => formatUsd(BigInt(args[i] ?? "0"))
  const when = (i: number) => shortDate(Number(args[i] ?? 0) * 1000)
  switch (errorName) {
    case "AllowanceExceeded": {
      // (id, requested, spentThisPeriod, capPerPeriod, periodEnd)
      const left = BigInt(args[3] ?? "0") - BigInt(args[2] ?? "0")
      return {
        condition: "allowance-exceeded",
        values: {
          app: appName,
          left: formatUsd(left > 0n ? left : 0n),
          reset: when(4),
          needed: usd(1),
        },
      }
    }
    case "OverMaxPerSpend":
      return {
        condition: "over-max-per-spend",
        values: { app: appName, most: usd(2), needed: usd(1) },
      }
    case "LifetimeExceeded":
      return { condition: "lifetime-exceeded", values: { app: appName } }
    case "RecipientNotAllowed":
      return { condition: "bill-not-in-allowance", values: { app: appName } }
    case "AllowanceNotActive": {
      // (id, now, start, end)
      const early = Number(args[1] ?? 0) < Number(args[2] ?? 0)
      return {
        condition: "allowance-not-active",
        values: {
          app: appName,
          startsOrEnded: t(
            early
              ? "condition.allowance-not-active.starts"
              : "condition.allowance-not-active.ended",
          ),
          date: when(early ? 2 : 3),
        },
      }
    }
    case "AllowanceIsRevoked":
      return {
        condition: "allowance-stopped",
        values: { app: appName, date: shortDate(Date.now()) },
      }
    case "ShopKindNotAllowed":
      return { condition: "shop-kind-off", values: { kind: args[1] ?? "" } }
    case "NotEnoughDollars":
      // (account, balance, requested)
      return { condition: "not-enough-dollars", values: { balance: usd(1), total: usd(2) } }
    default:
      // a card's decline is stored as the gateway's reason with its values ("most=$0.10")
      if (/^[a-z]+(-[a-z]+)+$/.test(errorName))
        return {
          condition: errorName,
          values: Object.fromEntries(
            args.map((a) => [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)]),
          ),
        }
      return { condition: "refused", values: { error: errorName } }
  }
}

/** The account's latest refusals across its AI apps, newest first (Home's Needs you and Activity, D-S05-14). */
export async function accountRefusals(
  db: Db,
  accountId: string,
  limit = 20,
): Promise<AccountRefusalView[]> {
  const rows = await db
    .select({ r: agentRefusal, appName: oauthGrant.appName, grantId: oauthGrant.id })
    .from(agentRefusal)
    .innerJoin(agentAllowance, eq(agentAllowance.id, agentRefusal.agentAllowanceId))
    .innerJoin(oauthGrant, eq(oauthGrant.id, agentAllowance.grantId))
    .where(and(eq(agentRefusal.accountId, accountId), ne(agentRefusal.errorName, "aevum-late")))
    .orderBy(desc(agentRefusal.createdAt))
    .limit(limit)
  return rows.map(({ r, appName, grantId }) => ({
    id: r.id,
    kind: r.kind,
    ...refusalCondition(r.errorName, r.args, appName),
    asked: r.asked,
    txHash: r.txHash,
    createdAt: r.createdAt.toISOString(),
    appName,
    grantId,
  }))
}

export async function refusalViews(
  db: Db,
  allowanceRowIds: string[],
  appName: string,
  limit = 20,
): Promise<AgentRefusalView[]> {
  if (allowanceRowIds.length === 0) return []
  const rows = await db
    .select()
    .from(agentRefusal)
    .where(
      and(
        inArray(agentRefusal.agentAllowanceId, allowanceRowIds),
        // rows from before slow-network declines stopped being written as refusals
        ne(agentRefusal.errorName, "aevum-late"),
      ),
    )
    .orderBy(desc(agentRefusal.createdAt))
    .limit(limit)
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    ...refusalCondition(r.errorName, r.args, appName),
    asked: r.asked,
    txHash: r.txHash,
    createdAt: r.createdAt.toISOString(),
  }))
}

// ------------------------------------------------------------------ what the app shows

export async function allowanceView(row: AllowanceRow): Promise<AgentAllowanceView> {
  const live = row.state === "active" || row.state === "stopping"
  const a = live ? await availableOf(row.allowanceId) : null
  const ended = row.state === "active" && row.endsAt.getTime() <= Date.now()
  return {
    id: row.id,
    state: ended ? "ended" : row.state,
    chainId: row.allowanceId,
    cap: row.capPerPeriod.toString(),
    most: row.maxPerSpend.toString(),
    lifetime: row.lifetimeCap.toString(),
    period: PERIOD_NAME[row.period] ?? "30d",
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    bills: row.bills.map(({ recipientHash: _r, ...b }) => b),
    shopKinds: kindsOf(row.shopKinds),
    cardId: row.cardId,
    spent: a ? a.spent.toString() : null,
    left: a ? a.left.toString() : null,
    periodEndsAt: a ? new Date(Number(a.periodEnd) * 1000).toISOString() : null,
    approveTx: row.approveTx,
    revokeTx: row.revokeTx,
    stoppedBy: row.stoppedBy,
    stoppedAt: row.stoppedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }
}

export async function grantView(db: Db, g: GrantRow): Promise<AgentGrantView> {
  const [latest] = await db
    .select()
    .from(agentAllowance)
    .where(
      and(
        eq(agentAllowance.grantId, g.id),
        inArray(agentAllowance.state, ["active", "stopping", "stopped"]),
      ),
    )
    .orderBy(desc(agentAllowance.createdAt))
    .limit(1)
  return {
    id: g.id,
    appName: g.appName,
    label: g.clientLabel,
    verified: g.verified,
    scopes: g.scopes,
    agentKey: g.agentKey,
    createdAt: g.createdAt.toISOString(),
    lastUsedAt: g.lastUsedAt?.toISOString() ?? null,
    revokedAt: g.revokedAt?.toISOString() ?? null,
    allowance: latest ? await allowanceView(latest) : null,
  }
}

/** Autopay's AI apps tab: every app connected now, then those disconnected in the last 30 days. */
export async function agentGrants(db: Db, accountId: string): Promise<AgentGrantView[]> {
  const rows = await db
    .select()
    .from(oauthGrant)
    .where(eq(oauthGrant.accountId, accountId))
    .orderBy(desc(oauthGrant.createdAt))
    .limit(30)
  const shown = rows.filter((g) => !g.revokedAt || Date.now() - g.revokedAt.getTime() < 30 * DAY_MS)
  return Promise.all(shown.map((g) => grantView(db, g)))
}

/** The allowance page (`/autopay/[id]`, where id is the grant). */
export async function agentGrantPage(
  db: Db,
  viewer: Viewer,
  grantId: string,
): Promise<AgentGrantAnswer | null> {
  const g = await ownGrant(db, viewer.accountId, grantId)
  if (!g) return null
  const rows = await db
    .select()
    .from(agentAllowance)
    .where(and(eq(agentAllowance.grantId, g.id), ne(agentAllowance.state, "signing")))
    .orderBy(desc(agentAllowance.createdAt))
  const ids = rows.map((r) => r.id)
  const shown = rows.filter((r) => r.state !== "failed")
  const cardId = shown.find((r) => r.cardId)?.cardId ?? null
  const [c] = cardId ? await db.select().from(card).where(eq(card.id, cardId)) : []
  const pays = ids.length
    ? await db
        .select({ p: payment, q: quote })
        .from(payment)
        .innerJoin(quote, eq(quote.id, payment.quoteId))
        .where(and(inArray(payment.agentAllowanceId, ids), ne(payment.status, "not_funded")))
        .orderBy(desc(payment.createdAt))
        .limit(50)
    : []
  const cardIds = [...new Set(rows.map((r) => r.cardId).filter((x): x is string => !!x))]
  return {
    grant: await grantView(db, g),
    history: await Promise.all(shown.map(allowanceView)),
    card: c ? await cardView(c) : null,
    payments: pays.map((r) => privatePayment(r.p, r.q)),
    purchases: (
      await Promise.all(cardIds.map((id) => purchaseViews(db, viewer.accountId, id)))
    ).flat(),
    refusals: await refusalViews(db, ids, g.appName),
  }
}

/** How many refusals were mined today for this allowance and for everyone (the budget, D-S05-7). */
export async function refusalsToday(db: Db, allowanceRowId: string, now = Date.now()) {
  const day = lagosDay(now)
  const since = new Date(`${day}T00:00:00+01:00`)
  const [mine, all] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(agentRefusal)
      .where(
        and(
          eq(agentRefusal.agentAllowanceId, allowanceRowId),
          gt(agentRefusal.createdAt, since),
          sql`${agentRefusal.txHash} is not null`,
        ),
      ),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(agentRefusal)
      .where(and(gt(agentRefusal.createdAt, since), sql`${agentRefusal.txHash} is not null`)),
  ])
  return { mine: mine[0]?.n ?? 0, all: all[0]?.n ?? 0 }
}

/** Cards an AI app owns are changed and stopped from its allowance page, never alone (Codex #10). */
export const isAgentCard = (c: Pick<CardRow, "agentGrantId">) => c.agentGrantId !== null
