/**
 * The account in Settings (acceptance/S06.md D-S06-10, D-S06-11, D-S06-12): its name and notice switches, its devices
 * (add one by QR, remove one) and deleting it. Every change on chain is one operation signed with Face ID from a device
 * already on the account; `settleAccountOperation` applies a mined result in the same transaction as the operation's
 * status, and the sweep finishes what a crash left (a deletion's erase is idempotent and resumed).
 */

import { generateRegistrationOptions } from "@simplewebauthn/server"
import type {
  AccountPreparedAnswer,
  AccountSubmitAnswer,
  AssertionJSON,
  DeleteReadBack,
  DeviceView,
  JoinView,
  NoticeTopicId,
  SettingsView,
} from "@uchi/api"
import { NOTICE_TOPICS } from "@uchi/api"
import {
  addresses,
  allowancesAbi,
  billAccountAbi,
  challengeFromHash,
  encodePasskeySignature,
  fromBrowserAssertion,
  invoicesAbi,
  type RpcUserOp,
  verifyPasskeySignature,
} from "@uchi/chain"
import { MINUTE, PASSKEY_TIMEOUT_MS, SESSION_TTL_MS } from "@uchi/config"
import { type ConditionId, formatUsd, type PaymentStatus } from "@uchi/core"
import {
  account,
  agentAllowance,
  agentPay,
  agentRefusal,
  attempt,
  autoRun,
  autoTopup,
  card,
  cardLimit,
  cardShare,
  type Db,
  device,
  deviceJoin,
  email,
  emailAddress,
  invoice,
  notice,
  oauthGrant,
  oauthRequest,
  oauthToken,
  passkey,
  payLink,
  payment,
  purchase,
  purchaseStep,
  pushSubscription,
  quote,
  savedBill,
  session,
  sticker,
  userOp,
} from "@uchi/db"
import { t } from "@uchi/i18n"
import { and, desc, eq, gt, inArray, isNotNull, isNull, ne, notExists, or, sql } from "drizzle-orm"
import { encodeAbiParameters, erc20Abi, type Hex, keccak256 } from "viem"
import type { z } from "zod"
import { chainAllowance } from "./agents.ts"
import {
  checkRegistration,
  passkeysOf,
  type SignedIn,
  saveChallenge,
  takeChallenge,
  type Viewer,
} from "./auth.ts"
import { closeAtIssuer, owedOf } from "./cards.ts"
import {
  aevumStoppedSince,
  BundlerError,
  balanceOf,
  bundler,
  getUserOpReceipt,
  hasCode,
  headBlock,
} from "./chain.ts"
import { newId, random32, randomToken, sha256Hex } from "./crypto.ts"
import { confirmedFor } from "./email-queue.ts"
import { emailOf, sendAccountDeletedEmail } from "./emails.ts"
import { env } from "./env.ts"
import { eraseInvoices } from "./invoices.ts"
import { addNotice } from "./notices.ts"
import { notify, topics } from "./notify.ts"
import { buildOperation } from "./pay.ts"

type Condition = { kind: "condition"; id: ConditionId; values: Record<string, string> }
const condition = (id: ConditionId, values: Record<string, string> = {}): Condition => ({
  kind: "condition",
  id,
  values,
})

const JOIN_TTL_MS = 10 * MINUTE
const ACCOUNT_PURPOSES = ["device-add", "device-remove", "account-delete"] as const
/** A payment still on its way: deletion waits for it (`payment-in-flight`). */
const IN_FLIGHT: PaymentStatus[] = [
  "signing",
  "held",
  "sent",
  "taking_longer",
  "unresolved",
  "refunding",
]

// ------------------------------------------------------------------ name and switches

/** Every topic with its switch: on unless turned off; security is always on. */
export function prefsOf(
  p: Partial<Record<NoticeTopicId, boolean>>,
): Record<NoticeTopicId, boolean> {
  return Object.fromEntries(
    NOTICE_TOPICS.map((k) => [k, k === "security" ? true : p[k] !== false]),
  ) as Record<NoticeTopicId, boolean>
}

/** "iPhone", "Mac", "Android", "Windows", "Linux": what the Devices list calls the browser that made a passkey. */
export function deviceNameOf(userAgent: string | null | undefined): string | null {
  const ua = userAgent ?? ""
  if (/iPhone/.test(ua)) return "iPhone"
  if (/iPad/.test(ua)) return "iPad"
  if (/Android/.test(ua)) return "Android"
  if (/Macintosh|Mac OS X/.test(ua)) return "Mac"
  if (/Windows/.test(ua)) return "Windows"
  if (/CrOS/.test(ua)) return "Chromebook"
  if (/Linux/.test(ua)) return "Linux"
  return null
}

/** Names a passkey after the browser that used it, once (sign-up and sign-in call it). */
export async function nameDevice(db: Db, credentialId: string, userAgent: string | null) {
  const name = deviceNameOf(userAgent)
  if (!name) return
  await db
    .update(passkey)
    .set({ deviceName: name })
    .where(and(eq(passkey.credentialId, credentialId), isNull(passkey.deviceName)))
}

export async function settingsOf(
  db: Db,
  viewer: Viewer,
  thisCredential: string | null,
): Promise<SettingsView> {
  const [[a], keys, subs, mail] = await Promise.all([
    db.select().from(account).where(eq(account.id, viewer.accountId)),
    db
      .select()
      .from(passkey)
      .where(and(eq(passkey.accountId, viewer.accountId), eq(passkey.state, "active")))
      .orderBy(passkey.createdAt),
    db
      .select({ id: pushSubscription.id })
      .from(pushSubscription)
      .where(eq(pushSubscription.accountId, viewer.accountId))
      .limit(1),
    emailOf(db, { kind: "account", id: viewer.accountId }),
  ])
  if (!a) throw new Error("account missing")
  const devices: DeviceView[] = keys.map((k) => ({
    credentialId: k.credentialId,
    name: k.deviceName,
    state: k.state,
    createdAt: k.createdAt.toISOString(),
    lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
    thisOne: k.credentialId === thisCredential,
  }))
  return {
    address: a.address,
    displayName: a.displayName,
    email: mail,
    prefs: prefsOf(a.notifyPrefs),
    devices,
    pushOn: subs.length > 0,
    createdAt: a.createdAt.toISOString(),
  }
}

/** The name shown on pay links and to family; empty clears it. */
export async function setDisplayName(db: Db, viewer: Viewer, name: string): Promise<string | null> {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 40)
  const value = clean.length > 0 ? clean : null
  await db.update(account).set({ displayName: value }).where(eq(account.id, viewer.accountId))
  return value
}

export async function setNotifyPref(
  db: Db,
  viewer: Viewer,
  topic: Exclude<NoticeTopicId, "security">,
  on: boolean,
): Promise<Record<NoticeTopicId, boolean>> {
  const [row] = await db
    .update(account)
    .set({ notifyPrefs: sql`${account.notifyPrefs} || ${JSON.stringify({ [topic]: on })}::jsonb` })
    .where(eq(account.id, viewer.accountId))
    .returning({ prefs: account.notifyPrefs })
  return prefsOf(row?.prefs ?? {})
}

// ------------------------------------------------------------------ add a device by QR

/** Four digits from the new key, shown on both screens before Add with Face ID (Codex #4). */
export function matchOf(qx: string, qy: string): string {
  const h = sha256Hex(`${qx.toLowerCase()}${qy.toLowerCase()}`)
  return (Number.parseInt(h.slice(0, 8), 16) % 10_000).toString().padStart(4, "0")
}

type JoinRow = typeof deviceJoin.$inferSelect

async function joinMatch(db: Db, row: JoinRow): Promise<string | null> {
  if (!row.credentialId) return null
  const [k] = await db
    .select({ qx: passkey.qx, qy: passkey.qy })
    .from(passkey)
    .where(eq(passkey.credentialId, row.credentialId))
  return k ? matchOf(k.qx, k.qy) : null
}

async function joinViewOf(db: Db, row: JoinRow, url: string | null = null): Promise<JoinView> {
  const expired =
    row.expiresAt.getTime() < Date.now() && (row.state === "waiting" || row.state === "joined")
  return {
    id: row.id,
    state: expired ? "expired" : row.state,
    url,
    expiresAt: row.expiresAt.toISOString(),
    deviceName: row.deviceName,
    match: expired ? null : await joinMatch(db, row),
  }
}

/** Drops a join's waiting passkey (cancelled, expired or failed): it never signs anything. */
async function dropPending(db: Pick<Db, "delete">, credentialId: string | null) {
  if (!credentialId) return
  await db
    .delete(passkey)
    .where(and(eq(passkey.credentialId, credentialId), eq(passkey.state, "pending")))
}

/** Add a device: a one-use link for 10 minutes, shown as a QR on this device. An older waiting one is cancelled. */
export async function startJoin(db: Db, viewer: Viewer): Promise<JoinView> {
  const older = await db
    .update(deviceJoin)
    .set({ state: "cancelled" })
    .where(
      and(
        eq(deviceJoin.accountId, viewer.accountId),
        inArray(deviceJoin.state, ["waiting", "joined"]),
      ),
    )
    .returning({ credentialId: deviceJoin.credentialId })
  for (const o of older) await dropPending(db, o.credentialId)
  const code = randomToken()
  const [row] = await db
    .insert(deviceJoin)
    .values({
      id: newId("dj"),
      accountId: viewer.accountId,
      codeHash: sha256Hex(code),
      expiresAt: new Date(Date.now() + JOIN_TTL_MS),
    })
    .returning()
  if (!row) throw new Error("join not saved")
  return joinViewOf(db, row, `${env.appOrigin()}/join/${code}`)
}

/** The join as the device that showed the QR sees it (polled until a new device has joined). */
export async function joinView(db: Db, viewer: Viewer, joinId: string): Promise<JoinView | null> {
  const [row] = await db
    .select()
    .from(deviceJoin)
    .where(and(eq(deviceJoin.id, joinId), eq(deviceJoin.accountId, viewer.accountId)))
  return row ? joinViewOf(db, row) : null
}

export async function cancelJoin(db: Db, viewer: Viewer, joinId: string): Promise<boolean> {
  const [row] = await db
    .update(deviceJoin)
    .set({ state: "cancelled" })
    .where(
      and(
        eq(deviceJoin.id, joinId),
        eq(deviceJoin.accountId, viewer.accountId),
        inArray(deviceJoin.state, ["waiting", "joined"]),
      ),
    )
    .returning({ credentialId: deviceJoin.credentialId })
  if (!row) return false
  await dropPending(db, row.credentialId)
  await notify(db, topics.account(viewer.accountId))
  return true
}

async function openJoin(db: Db, code: string): Promise<JoinRow | null> {
  const [row] = await db
    .select()
    .from(deviceJoin)
    .where(
      and(
        eq(deviceJoin.codeHash, sha256Hex(code)),
        eq(deviceJoin.state, "waiting"),
        gt(deviceJoin.expiresAt, new Date()),
      ),
    )
  return row ?? null
}

/** What the new device sees when it opens the link: whose account (its address, shortened) and how long is left. */
export async function joinLanding(
  db: Db,
  code: string,
): Promise<{ kind: "open"; address: string; name: string | null; expiresAt: string } | Condition> {
  const row = await openJoin(db, code)
  if (!row) return condition("device-join-expired")
  const [a] = await db
    .select({ address: account.address, name: account.displayName })
    .from(account)
    .where(eq(account.id, row.accountId))
  if (!a) return condition("device-join-expired")
  return { kind: "open", address: a.address, name: a.name, expiresAt: row.expiresAt.toISOString() }
}

/** Passkey options for the new device: this account's user handle, and none of its keys again. */
export async function joinOptions(db: Db, code: string) {
  const row = await openJoin(db, code)
  if (!row) return condition("device-join-expired")
  const [[a], keys] = await Promise.all([
    db.select().from(account).where(eq(account.id, row.accountId)),
    db.select().from(passkey).where(eq(passkey.accountId, row.accountId)),
  ])
  if (!a) return condition("device-join-expired")
  const options = await generateRegistrationOptions({
    rpName: t("passkey.rpName"),
    rpID: env.rpId(),
    userID: new TextEncoder().encode(a.id),
    userName: a.displayName ?? t("passkey.userNameShort", { address: a.address.slice(0, 6) }),
    attestationType: "none",
    supportedAlgorithmIDs: [-7],
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    excludeCredentials: keys.map((k) => ({
      id: k.credentialId,
      ...(k.transports ? { transports: k.transports as never } : {}),
    })),
    timeout: PASSKEY_TIMEOUT_MS,
  })
  const challengeId = await saveChallenge(db, "register", options.challenge)
  return { kind: "options" as const, challengeId, options }
}

/**
 * The new device made its passkey: kept `pending` (it signs nothing and can't sign in) until the old device's
 * `addPasskey` is mined. The new browser gets a claim it alone holds (a cookie) to be signed in afterwards.
 */
export async function joinVerify(
  db: Db,
  code: string,
  challengeId: string,
  response: Parameters<typeof checkRegistration>[1],
  userAgent: string | null,
): Promise<{ kind: "joined"; claim: string; match: string } | Condition | { kind: "refused" }> {
  const expected = await takeChallenge(db, challengeId, "register")
  if (!expected) return { kind: "refused" }
  const row = await openJoin(db, code)
  if (!row) return condition("device-join-expired")
  const checked = await checkRegistration(expected, response)
  if (!checked.ok) return { kind: "refused" }
  const { cred, qx, qy } = checked
  const claim = randomToken()
  const name = deviceNameOf(userAgent)
  const ok = await db.transaction(async (tx) => {
    const [taken] = await tx
      .update(deviceJoin)
      .set({
        state: "joined",
        credentialId: cred.id,
        deviceName: name,
        claimHash: sha256Hex(claim),
        // the old device has 10 minutes from here to add it
        expiresAt: new Date(Date.now() + JOIN_TTL_MS),
      })
      .where(and(eq(deviceJoin.id, row.id), eq(deviceJoin.state, "waiting")))
      .returning({ id: deviceJoin.id })
    if (!taken) return false
    const inserted = await tx
      .insert(passkey)
      .values({
        credentialId: cred.id,
        accountId: row.accountId,
        publicKey: Buffer.from(cred.publicKey).toString("base64url"),
        qx,
        qy,
        factorySalt: "0",
        counter: cred.counter,
        transports: cred.transports ?? null,
        deviceName: name,
        state: "pending",
      })
      .onConflictDoNothing()
      .returning({ id: passkey.credentialId })
    if (inserted.length === 0) throw new Error("passkey already known")
    return true
  })
  if (!ok) return condition("device-join-expired")
  await notify(db, topics.account(row.accountId))
  return { kind: "joined", claim, match: matchOf(qx, qy) }
}

/**
 * The new device asks where its join stands; once `addPasskey` is mined it gets its own session (one use: the claim
 * is cleared as the session is made).
 */
export async function joinClaim(
  db: Db,
  claim: string,
): Promise<
  | { kind: "signed-in"; signedIn: SignedIn }
  | { kind: "waiting"; state: JoinView["state"]; match: string | null }
  | { kind: "gone" }
> {
  const [row] = await db
    .select()
    .from(deviceJoin)
    .where(eq(deviceJoin.claimHash, sha256Hex(claim)))
  if (!row) return { kind: "gone" }
  if (row.state !== "added" || !row.credentialId) {
    const v = await joinViewOf(db, row)
    return { kind: "waiting", state: v.state, match: v.match }
  }
  const credentialId = row.credentialId
  const sessionToken = randomToken()
  const done = await db.transaction(async (tx) => {
    const [taken] = await tx
      .update(deviceJoin)
      .set({ claimHash: null })
      .where(and(eq(deviceJoin.id, row.id), eq(deviceJoin.claimHash, sha256Hex(claim))))
      .returning({ id: deviceJoin.id })
    if (!taken) return null
    await tx.insert(session).values({
      id: sha256Hex(sessionToken),
      accountId: row.accountId,
      credentialId,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    })
    const [a] = await tx
      .select({ address: account.address })
      .from(account)
      .where(eq(account.id, row.accountId))
    return a ?? null
  })
  if (!done) return { kind: "gone" }
  return {
    kind: "signed-in",
    signedIn: {
      accountId: row.accountId,
      address: done.address as Hex,
      sessionToken,
      credentialId,
      isNew: false,
    },
  }
}

// ------------------------------------------------------------------ operations

async function prepareOp(
  db: Db,
  viewer: Viewer,
  purpose: (typeof ACCOUNT_PURPOSES)[number],
  subject: string,
  calls: Parameters<typeof buildOperation>[2],
  signers?: (k: typeof passkey.$inferSelect) => boolean,
): Promise<AccountPreparedAnswer> {
  const keys = (await passkeysOf(db, viewer.accountId)).filter((k) => !signers || signers(k))
  const key = keys[0]
  if (!key) return condition("last-device")
  const deployed = await hasCode(viewer.address)
  const { op, hash } = await buildOperation(
    viewer.address,
    { qx: key.qx as Hex, qy: key.qy as Hex },
    calls,
    deployed ? null : { qx: key.qx as Hex, qy: key.qy as Hex, salt: BigInt(key.factorySalt) },
  )
  try {
    await db.insert(userOp).values({ hash, accountId: viewer.accountId, op, purpose, subject })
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

/** Add with Face ID: one operation, `addPasskey(qx, qy)` for the key the new device made, signed here. */
export async function prepareAddDevice(
  db: Db,
  viewer: Viewer,
  joinId: string,
): Promise<AccountPreparedAnswer> {
  const [row] = await db
    .select()
    .from(deviceJoin)
    .where(and(eq(deviceJoin.id, joinId), eq(deviceJoin.accountId, viewer.accountId)))
  if (!row || row.state !== "joined" || !row.credentialId || row.expiresAt.getTime() < Date.now())
    return condition("device-join-expired")
  const [k] = await db.select().from(passkey).where(eq(passkey.credentialId, row.credentialId))
  if (!k || k.state !== "pending") return condition("device-join-expired")
  const prepared = await prepareOp(db, viewer, "device-add", joinId, [
    {
      to: viewer.address,
      abi: billAccountAbi,
      functionName: "addPasskey",
      args: [k.qx as Hex, k.qy as Hex],
    },
  ])
  if (prepared.kind === "ready")
    await db
      .update(deviceJoin)
      .set({ state: "adding", userOpHash: prepared.userOpHash })
      .where(and(eq(deviceJoin.id, joinId), eq(deviceJoin.state, "joined")))
  return prepared
}

export const keyIdOf = (qx: Hex, qy: Hex) =>
  keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [qx, qy]))

/** Remove: `removePasskey(keyId)`, signed by another of the account's devices; never the last one. */
export async function prepareRemoveDevice(
  db: Db,
  viewer: Viewer,
  credentialId: string,
): Promise<AccountPreparedAnswer> {
  const keys = await passkeysOf(db, viewer.accountId)
  const target = keys.find((k) => k.credentialId === credentialId)
  if (!target) return condition("device-gone")
  if (keys.length < 2) return condition("last-device")
  return prepareOp(
    db,
    viewer,
    "device-remove",
    credentialId,
    [
      {
        to: viewer.address,
        abi: billAccountAbi,
        functionName: "removePasskey",
        args: [keyIdOf(target.qx as Hex, target.qy as Hex)],
      },
    ],
    (k) => k.credentialId !== credentialId,
  )
}

/** Face ID was closed: the operation is dropped; a join goes back to waiting for Add, a deletion is undone. */
export async function cancelAccountOperation(
  db: Db,
  viewer: Viewer,
  hash: string,
): Promise<boolean> {
  const [op] = await db
    .update(userOp)
    .set({ status: "abandoned", endedAt: new Date() })
    .where(
      and(
        eq(userOp.hash, hash),
        eq(userOp.accountId, viewer.accountId),
        eq(userOp.status, "prepared"),
      ),
    )
    .returning({ purpose: userOp.purpose, subject: userOp.subject })
  if (!op) return false
  if (op.purpose === "device-add" && op.subject)
    await db
      .update(deviceJoin)
      .set({ state: "joined", userOpHash: null })
      .where(and(eq(deviceJoin.id, op.subject), eq(deviceJoin.state, "adding")))
  if (op.purpose === "account-delete")
    await db.update(account).set({ deletingAt: null }).where(eq(account.id, viewer.accountId))
  return true
}

/** The signed operation: checked off chain, sent, followed for up to 20 s; the sweep finishes a slower one. */
export async function submitAccountOperation(
  db: Db,
  viewer: Viewer,
  hash: string,
  assertion: z.infer<typeof AssertionJSON>,
): Promise<AccountSubmitAnswer> {
  const [row] = await db
    .select()
    .from(userOp)
    .where(and(eq(userOp.hash, hash), eq(userOp.accountId, viewer.accountId)))
  if (!row || !(ACCOUNT_PURPOSES as readonly string[]).includes(row.purpose))
    return { kind: "refused", reason: "not-prepared" }
  if (row.status === "prepared") {
    const keys = await passkeysOf(db, viewer.accountId)
    const key = keys.find((k) => k.credentialId === assertion.id)
    // a device is removed by another device, never by itself
    if (!key || (row.purpose === "device-remove" && key.credentialId === row.subject))
      return { kind: "refused", reason: "signature" }
    const a = fromBrowserAssertion(assertion.response)
    const pub = { qx: key.qx as Hex, qy: key.qy as Hex }
    if (!verifyPasskeySignature(pub, row.hash as Hex, a, { origin: env.appOrigin() }))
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
      .where(and(eq(userOp.hash, row.hash), eq(userOp.status, "prepared")))
      .returning({ hash: userOp.hash })
    if (claimed) {
      try {
        await bundler<Hex>("eth_sendUserOperation", [op, addresses.entryPoint])
      } catch (e) {
        if (e instanceof BundlerError) {
          await settleAccountOperation(db, row.hash, { success: false, txHash: "" })
          console.error(`bundler refused account op ${row.hash}: ${e.message}`)
          return { kind: "refused", reason: "bundler" }
        }
      }
      const deadline = Date.now() + 20_000
      while (Date.now() < deadline) {
        const r = await getUserOpReceipt(row.hash as Hex).catch(() => null)
        if (r) {
          await settleAccountOperation(db, row.hash, {
            success: r.success,
            txHash: r.receipt.transactionHash,
          })
          break
        }
        await new Promise((res) => setTimeout(res, 1_000))
      }
    }
  }
  return accountOperationState(db, viewer, hash)
}

export async function accountOperationState(
  db: Db,
  viewer: Viewer,
  hash: string,
): Promise<AccountSubmitAnswer> {
  const [row] = await db
    .select({ status: userOp.status, purpose: userOp.purpose })
    .from(userOp)
    .where(and(eq(userOp.hash, hash), eq(userOp.accountId, viewer.accountId)))
  if (!row) return { kind: "refused", reason: "not-prepared" }
  if (row.status === "included") {
    if (row.purpose !== "account-delete") return { kind: "done" }
    const [a] = await db
      .select({ deletingAt: account.deletingAt })
      .from(account)
      .where(eq(account.id, viewer.accountId))
    return a?.deletingAt ? { kind: "sent" } : { kind: "done" }
  }
  if (row.status === "failed" || row.status === "abandoned") return { kind: "failed" }
  return { kind: "sent" }
}

/**
 * A mined (or failed) account operation, applied in the same transaction as its status: a device added or removed,
 * or a deletion whose revokes are on chain (the erase then runs, and is resumed by the sweep if it stopped).
 */
export async function settleAccountOperation(
  db: Db,
  hash: string,
  outcome: { success: boolean; txHash: string },
): Promise<void> {
  const op = await db.transaction(async (tx) => {
    const [op] = await tx
      .update(userOp)
      .set({
        status: outcome.success ? "included" : "failed",
        success: outcome.success,
        txHash: outcome.txHash || null,
        endedAt: new Date(),
      })
      .where(and(eq(userOp.hash, hash), inArray(userOp.status, ["prepared", "sending"])))
      .returning()
    if (!op?.subject) return op ?? null
    if (op.purpose === "device-add") {
      const [join] = await tx
        .update(deviceJoin)
        .set(
          outcome.success
            ? { state: "added", addedAt: new Date() }
            : { state: "joined", userOpHash: null },
        )
        .where(and(eq(deviceJoin.id, op.subject), eq(deviceJoin.state, "adding")))
        .returning()
      if (outcome.success && join?.credentialId) {
        await tx
          .update(passkey)
          .set({ state: "active" })
          .where(eq(passkey.credentialId, join.credentialId))
        await addNotice(tx, op.accountId, {
          kind: "device-added",
          values: { device: join.deviceName ?? t("devices.unnamed") },
          href: "/settings?tab=devices",
          dedupe: `device-added:${join.id}`,
        })
      }
    }
    if (op.purpose === "device-remove" && outcome.success) {
      const [gone] = await tx
        .delete(passkey)
        .where(and(eq(passkey.credentialId, op.subject), eq(passkey.accountId, op.accountId)))
        .returning({ name: passkey.deviceName })
      await tx.delete(session).where(eq(session.credentialId, op.subject))
      await addNotice(tx, op.accountId, {
        kind: "device-removed",
        values: { device: gone?.name ?? t("devices.unnamed") },
        href: "/settings?tab=devices",
        dedupe: `device-removed:${op.hash}`,
      })
    }
    if (op.purpose === "account-delete" && !outcome.success)
      await tx.update(account).set({ deletingAt: null }).where(eq(account.id, op.accountId))
    return op
  })
  if (!op) return
  if (op.purpose === "account-delete" && outcome.success) await eraseAccount(db, op.accountId)
  await notify(db, topics.account(op.accountId))
}

// ------------------------------------------------------------------ delete the account

/** Every allowance this account has on chain and hasn't revoked: AI apps, auto top-ups and cards, each id once. */
async function liveAllowanceIds(db: Db, accountId: string): Promise<Hex[]> {
  const [ai, auto, cards] = await Promise.all([
    db
      .select({ id: agentAllowance.allowanceId })
      .from(agentAllowance)
      .where(eq(agentAllowance.accountId, accountId)),
    db
      .select({ id: autoTopup.allowanceId })
      .from(autoTopup)
      .where(eq(autoTopup.accountId, accountId)),
    db.select({ id: card.allowanceId }).from(card).where(eq(card.accountId, accountId)),
  ])
  const ids = [
    ...new Set(
      [...ai, ...auto, ...cards].map((r) => r.id?.toLowerCase()).filter((x): x is string => !!x),
    ),
  ] as Hex[]
  const onChain = await Promise.all(ids.map((id) => chainAllowance(id).catch(() => null)))
  return ids.filter((_, i) => {
    const a = onChain[i]
    return a !== null && a !== undefined && !a.revoked
  })
}

/** What blocks a deletion: a payment on its way, a card purchase held, money owed on a card, an operation waiting. */
async function deleteBlocker(db: Db, viewer: Viewer): Promise<Condition | null> {
  const [live] = await db
    .select({ id: payment.id, last4: payment.numberLast4 })
    .from(payment)
    .where(and(eq(payment.accountId, viewer.accountId), inArray(payment.status, IN_FLIGHT)))
    .limit(1)
  if (live) return condition("payment-in-flight", { id: live.id, last4: live.last4 })
  const [held] = await db
    .select({ id: purchase.id, shop: purchase.shop })
    .from(purchase)
    .where(
      and(
        eq(purchase.accountId, viewer.accountId),
        inArray(purchase.status, ["deciding", "held", "paid_some_held"]),
      ),
    )
    .limit(1)
  if (held) return condition("purchase-held", { id: held.id, shop: held.shop })
  const owed = await owedOf(viewer.address)
  if (owed > 0n) {
    const [c] = await db
      .select({ id: card.id })
      .from(card)
      .where(eq(card.accountId, viewer.accountId))
      .orderBy(desc(card.createdAt))
      .limit(1)
    return condition("owed-open", { id: c?.id ?? "", owed: formatUsd(owed) })
  }
  const [op] = await db
    .select({ hash: userOp.hash })
    .from(userOp)
    .where(
      and(eq(userOp.accountId, viewer.accountId), inArray(userOp.status, ["prepared", "sending"])),
    )
    .limit(1)
  if (op) return condition("another-tab")
  if (await aevumStoppedSince()) return condition("aevum-stopped")
  return null
}

/** The read-back before Face ID: what goes, and the dollars that stay at the address. */
export async function deleteReadBack(db: Db, viewer: Viewer): Promise<DeleteReadBack> {
  const blocked = await deleteBlocker(db, viewer)
  if (blocked) return blocked
  const id = viewer.accountId
  const count = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0
  const n = sql<number>`count(*)::int`
  const [balance, allowances, autoTopups, aiApps, cards, savedBills, payments, openInvoices] =
    await Promise.all([
      balanceOf(viewer.address),
      liveAllowanceIds(db, id),
      count(
        db
          .select({ n })
          .from(autoTopup)
          .where(
            and(eq(autoTopup.accountId, id), inArray(autoTopup.state, ["active", "stopping"])),
          ),
      ),
      count(
        db
          .select({ n: sql<number>`count(distinct ${agentAllowance.grantId})::int` })
          .from(agentAllowance)
          .where(and(eq(agentAllowance.accountId, id), eq(agentAllowance.state, "active"))),
      ),
      count(
        db
          .select({ n })
          .from(card)
          .where(and(eq(card.accountId, id), inArray(card.state, ["making", "ready", "frozen"]))),
      ),
      count(db.select({ n }).from(savedBill).where(eq(savedBill.accountId, id))),
      count(db.select({ n }).from(payment).where(eq(payment.accountId, id))),
      // signed and unpaid: Delete cancels them on Aevum in the same operation (C21)
      count(
        db
          .select({ n })
          .from(invoice)
          .where(and(eq(invoice.accountId, id), eq(invoice.status, "open"))),
      ),
    ])
  return {
    kind: "ready",
    balance: balance.toString(),
    address: viewer.address,
    allowances: allowances.length,
    autoTopups,
    aiApps,
    cards,
    savedBills,
    payments,
    openInvoices,
  }
}

/**
 * Delete account: marked deleting first (nothing new starts), then one operation revokes every live allowance and
 * sets the token approval to Allowances back to 0 (so there is always one call to sign).
 */
export async function prepareDeleteAccount(db: Db, viewer: Viewer): Promise<AccountPreparedAnswer> {
  const blocked = await deleteBlocker(db, viewer)
  if (blocked) return blocked
  const ids = await liveAllowanceIds(db, viewer.accountId)
  // every invoice this account signed and nobody paid stops being payable, in the same operation (S06b C21)
  const [signed] = await db
    .select({ id: invoice.id })
    .from(invoice)
    .where(and(eq(invoice.accountId, viewer.accountId), ne(invoice.status, "draft")))
    .limit(1)
  await db.update(account).set({ deletingAt: new Date() }).where(eq(account.id, viewer.accountId))
  const prepared = await prepareOp(db, viewer, "account-delete", viewer.accountId, [
    ...ids.map((id) => ({
      to: addresses.allowances,
      abi: allowancesAbi,
      functionName: "revoke",
      args: [id],
    })),
    {
      to: addresses.tusd8,
      abi: erc20Abi,
      functionName: "approve",
      args: [addresses.allowances, 0n],
    },
    ...(signed
      ? [{ to: addresses.invoices, abi: invoicesAbi, functionName: "bumpEpoch", args: [] }]
      : []),
  ])
  if (prepared.kind !== "ready")
    await db.update(account).set({ deletingAt: null }).where(eq(account.id, viewer.accountId))
  return prepared
}

/** Is this account being deleted? New payments, cards, allowances and auto top-ups refuse while it is. */
export async function isDeleting(db: Db, accountId: string): Promise<boolean> {
  const [a] = await db
    .select({ at: account.deletingAt })
    .from(account)
    .where(eq(account.id, accountId))
  return !!a?.at
}

/**
 * The erase, after the revokes are mined: cards closed at the issuer, the "deleted" email sent to a confirmed address,
 * then one transaction deletes the account's records in dependency order. Kept: the account row (its address), its
 * passkeys (their keys are on chain), its starter grant (a return never claims starter dollars again), and a history
 * watermark. The recipient salt is rotated so no old recipient hash can be matched to it again. Idempotent.
 */
export async function eraseAccount(db: Db, accountId: string): Promise<void> {
  const [a] = await db.select().from(account).where(eq(account.id, accountId))
  if (!a?.deletingAt) return
  const liveCards = await db
    .update(card)
    .set({ state: "stopping" })
    .where(and(eq(card.accountId, accountId), inArray(card.state, ["making", "ready", "frozen"])))
    .returning({ id: card.id })
  for (const c of liveCards) await closeAtIssuer(db, c.id)
  // read before the addresses go; sent once the erase has committed, so a stopped erase's retries don't send it again
  const to = await confirmedFor(db, { kind: "account", id: accountId })

  await db.transaction(async (tx) => {
    const payments = tx
      .select({ id: payment.id })
      .from(payment)
      .where(eq(payment.accountId, accountId))
    const quotes = tx.select({ id: quote.id }).from(quote).where(eq(quote.accountId, accountId))
    const links = tx
      .select({ id: payLink.id })
      .from(payLink)
      .where(eq(payLink.ownerAccountId, accountId))
    const allowances = tx
      .select({ id: agentAllowance.id })
      .from(agentAllowance)
      .where(eq(agentAllowance.accountId, accountId))
    const grants = tx
      .select({ id: oauthGrant.id })
      .from(oauthGrant)
      .where(eq(oauthGrant.accountId, accountId))
    const cards = tx.select({ id: card.id }).from(card).where(eq(card.accountId, accountId))
    const purchases = tx
      .select({ id: purchase.id })
      .from(purchase)
      .where(eq(purchase.accountId, accountId))
    const addressIds = tx
      .select({ id: emailAddress.id })
      .from(emailAddress)
      .where(
        or(
          eq(emailAddress.accountId, accountId),
          inArray(emailAddress.linkId, links),
          inArray(emailAddress.paymentId, payments),
        ),
      )

    // AI apps, auto top-ups and the scheduler's runs
    await tx
      .delete(agentPay)
      .where(
        or(
          inArray(agentPay.agentAllowanceId, allowances),
          inArray(agentPay.quoteId, quotes),
          inArray(agentPay.paymentId, payments),
        ),
      )
    await tx.delete(agentRefusal).where(eq(agentRefusal.accountId, accountId))
    await tx.delete(autoRun).where(eq(autoRun.accountId, accountId))
    await tx.delete(autoTopup).where(eq(autoTopup.accountId, accountId))
    await tx.delete(userOp).where(eq(userOp.accountId, accountId))
    // invoices: drafts go, signed ones stay as tombstones with nothing private (S06b, Codex's second pass #2)
    await eraseInvoices(tx, accountId)
    await tx.delete(agentAllowance).where(eq(agentAllowance.accountId, accountId))
    await tx.delete(oauthToken).where(inArray(oauthToken.grantId, grants))
    await tx.delete(oauthRequest).where(eq(oauthRequest.accountId, accountId))
    await tx.delete(oauthGrant).where(eq(oauthGrant.accountId, accountId))
    // the card
    await tx.delete(purchaseStep).where(inArray(purchaseStep.purchaseId, purchases))
    await tx.delete(purchase).where(eq(purchase.accountId, accountId))
    await tx.delete(cardShare).where(inArray(cardShare.cardId, cards))
    await tx.delete(cardLimit).where(inArray(cardLimit.cardId, cards))
    await tx.delete(card).where(eq(card.accountId, accountId))
    // emails, notices, push
    await tx.delete(email).where(inArray(email.addressId, addressIds))
    await tx
      .delete(emailAddress)
      .where(
        or(
          eq(emailAddress.accountId, accountId),
          inArray(emailAddress.linkId, links),
          inArray(emailAddress.paymentId, payments),
        ),
      )
    await tx.delete(notice).where(eq(notice.accountId, accountId))
    await tx.delete(pushSubscription).where(eq(pushSubscription.accountId, accountId))
    await tx.delete(deviceJoin).where(eq(deviceJoin.accountId, accountId))
    // bills, links, stickers, payments and their quotes
    await tx.delete(sticker).where(eq(sticker.accountId, accountId))
    await tx.delete(payLink).where(eq(payLink.ownerAccountId, accountId))
    await tx.delete(attempt).where(inArray(attempt.paymentId, payments))
    await tx.delete(payment).where(eq(payment.accountId, accountId))
    await tx
      .delete(quote)
      .where(
        and(
          eq(quote.accountId, accountId),
          notExists(tx.select({ one: sql`1` }).from(payment).where(eq(payment.quoteId, quote.id))),
          notExists(
            tx.select({ one: sql`1` }).from(agentPay).where(eq(agentPay.quoteId, quote.id)),
          ),
        ),
      )
    // a link someone made from one of these bills without this account (a sticker's tap, a device not signed in) may
    // carry another payer's payment: it is closed and lets go of the bill instead of being deleted (10 Dec walk)
    const bills = tx
      .select({ id: savedBill.id })
      .from(savedBill)
      .where(eq(savedBill.accountId, accountId))
    await tx
      .update(payLink)
      .set({ status: "cancelled", endedAt: new Date() })
      .where(and(inArray(payLink.savedBillId, bills), eq(payLink.status, "open")))
    await tx.update(payLink).set({ savedBillId: null }).where(inArray(payLink.savedBillId, bills))
    await tx.delete(savedBill).where(eq(savedBill.accountId, accountId))
    // sign-ins: every session ends; browsers forget the account; a device still joining is dropped
    await tx.delete(session).where(eq(session.accountId, accountId))
    await tx.update(device).set({ accountId: null }).where(eq(device.accountId, accountId))
    await tx
      .delete(passkey)
      .where(and(eq(passkey.accountId, accountId), eq(passkey.state, "pending")))
    await tx
      .update(account)
      .set({
        recipientSalt: random32(),
        contactPhone: null,
        displayName: null,
        notifyPrefs: {},
        pushAskedAt: null,
        historyFrom: new Date(),
        deletingAt: null,
      })
      .where(eq(account.id, accountId))
  })
  for (const m of to) await sendAccountDeletedEmail(m.address, a.address).catch(() => false)
}

/** The sweep's part: a deletion whose operation was mined but whose erase stopped (a crash) is finished. */
export async function resumeDeletions(db: Db): Promise<void> {
  const rows = await db
    .select({ id: account.id })
    .from(account)
    .innerJoin(
      userOp,
      and(
        eq(userOp.accountId, account.id),
        eq(userOp.purpose, "account-delete"),
        eq(userOp.status, "included"),
      ),
    )
    .where(and(isNotNull(account.deletingAt), ne(account.kind, "wallet")))
  for (const r of rows) await eraseAccount(db, r.id).catch((e) => console.error("erase", e))
}

/** Joins nobody finished: expired, their waiting passkeys dropped. */
export async function dropStaleJoins(db: Db): Promise<void> {
  const stale = await db
    .update(deviceJoin)
    .set({ state: "cancelled" })
    .where(
      and(
        inArray(deviceJoin.state, ["waiting", "joined"]),
        sql`${deviceJoin.expiresAt} < now() - interval '1 minute'`,
      ),
    )
    .returning({ credentialId: deviceJoin.credentialId })
  for (const s of stale) await dropPending(db, s.credentialId)
}
