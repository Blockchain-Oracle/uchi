/**
 * Passkeys and sessions (acceptance/S02.md D-S02-2, D-S02-3). One RP ID and one allowed origin, ES256 only, user
 * verification required, discoverable credentials. A registration makes one canonical row per credential, with the
 * address `BillAccountFactory.getAddress(qx, qy, 0)`; a retry of the same credential finds the same row.
 */
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server"
import { cose, decodeCredentialPublicKey, isoBase64URL } from "@simplewebauthn/server/helpers"
import { addresses, billAccountFactoryAbi } from "@uchi/chain"
import { PASSKEY_TIMEOUT_MS, SESSION_TTL_MS } from "@uchi/config"
import { account, challenge, type Db, passkey, session } from "@uchi/db"
import { lang, localeTag, t } from "@uchi/i18n"
import { and, eq, gt, isNull } from "drizzle-orm"
import { bytesToHex, type Hex } from "viem"
import { publicClient } from "./chain.ts"
import { random32, randomToken, sha256Hex } from "./crypto.ts"
import { env } from "./env.ts"

/** The account's factory salt: always 0, so one passkey has one address. */
export const FACTORY_SALT = 0n
const ES256 = -7

export const SESSION_COOKIE = "uchi_session"

export async function saveChallenge(db: Db, kind: "register" | "sign_in", value: string) {
  const [row] = await db
    .insert(challenge)
    .values({
      kind,
      challenge: value,
      expiresAt: new Date(Date.now() + PASSKEY_TIMEOUT_MS + 30_000),
    })
    .returning({ id: challenge.id })
  if (!row) throw new Error("challenge not saved")
  return row.id
}

/** Takes a challenge once; a second use, or a late one, gets nothing. */
export async function takeChallenge(
  db: Db,
  id: string,
  kind: "register" | "sign_in",
): Promise<string | null> {
  const [row] = await db
    .update(challenge)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(challenge.id, id),
        eq(challenge.kind, kind),
        isNull(challenge.usedAt),
        gt(challenge.expiresAt, new Date()),
      ),
    )
    .returning({ challenge: challenge.challenge })
  return row?.challenge ?? null
}

export async function registrationOptions(db: Db) {
  const options = await generateRegistrationOptions({
    rpName: t("passkey.rpName"),
    rpID: env.rpId(),
    userName: t("passkey.userName", {
      date: new Date().toLocaleDateString(localeTag(), {
        day: "numeric",
        month: "short",
        year: "numeric",
      }),
    }),
    attestationType: "none",
    supportedAlgorithmIDs: [ES256],
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    timeout: PASSKEY_TIMEOUT_MS,
  })
  const challengeId = await saveChallenge(db, "register", options.challenge)
  return { challengeId, options }
}

export type SignedIn = {
  accountId: string
  address: Hex
  sessionToken: string
  credentialId: string
  isNew: boolean
}

/** The account address a passkey's key gives, read from the factory on chain. */
export async function addressFor(qx: Hex, qy: Hex): Promise<Hex> {
  const a = await publicClient().readContract({
    address: addresses.accountFactory,
    abi: billAccountFactoryAbi,
    functionName: "getAddress",
    args: [qx, qy, FACTORY_SALT],
  })
  return (a as string).toLowerCase() as Hex
}

/** A new passkey's credential and P-256 key, from a registration over the expected challenge. */
type NewCredential = NonNullable<
  Awaited<ReturnType<typeof verifyRegistrationResponse>>["registrationInfo"]
>["credential"]
export type CheckedRegistration =
  | { ok: false; error: "unverified" | "not-p256" }
  | { ok: true; cred: NewCredential; qx: Hex; qy: Hex }

export async function checkRegistration(
  expected: string,
  response: Parameters<typeof verifyRegistrationResponse>[0]["response"],
): Promise<CheckedRegistration> {
  const result = await verifyRegistrationResponse({
    response,
    expectedChallenge: expected,
    expectedOrigin: env.appOrigin(),
    expectedRPID: env.rpId(),
    requireUserVerification: true,
    supportedAlgorithmIDs: [ES256],
  }).catch(() => null)
  if (!result?.verified) return { ok: false, error: "unverified" }
  const cred = result.registrationInfo.credential
  const key = decodeCredentialPublicKey(cred.publicKey)
  if (
    !cose.isCOSEPublicKeyEC2(key) ||
    key.get(cose.COSEKEYS.alg) !== cose.COSEALG.ES256 ||
    key.get(cose.COSEKEYS.crv) !== cose.COSECRV.P256
  ) {
    return { ok: false, error: "not-p256" }
  }
  const x = key.get(cose.COSEKEYS.x)
  const y = key.get(cose.COSEKEYS.y)
  if (!x || !y) return { ok: false, error: "not-p256" }
  return { ok: true, cred, qx: bytesToHex(x, { size: 32 }), qy: bytesToHex(y, { size: 32 }) }
}

export async function verifyRegistration(
  db: Db,
  challengeId: string,
  response: Parameters<typeof verifyRegistrationResponse>[0]["response"],
): Promise<SignedIn | { error: "challenge" | "unverified" | "not-p256" }> {
  const expected = await takeChallenge(db, challengeId, "register")
  if (!expected) return { error: "challenge" }
  const checked = await checkRegistration(expected, response)
  if (!checked.ok) return { error: checked.error }
  const { cred, qx, qy } = checked
  const address = await addressFor(qx, qy)

  return db.transaction(async (tx) => {
    // the same credential, registered again (a retry), finds its own row and address
    const [known] = await tx.select().from(passkey).where(eq(passkey.credentialId, cred.id))
    let accountId: string
    let isNew = false
    if (known) {
      accountId = known.accountId
    } else {
      await tx
        .insert(account)
        .values({ address, recipientSalt: random32(), lang: lang() })
        .onConflictDoNothing()
      const [acct] = await tx
        .select({ id: account.id })
        .from(account)
        .where(eq(account.address, address))
      if (!acct) throw new Error("account not saved")
      accountId = acct.id
      await tx.insert(passkey).values({
        credentialId: cred.id,
        accountId,
        publicKey: isoBase64URL.fromBuffer(cred.publicKey),
        qx,
        qy,
        factorySalt: FACTORY_SALT.toString(),
        counter: cred.counter,
        transports: cred.transports ?? null,
      })
      isNew = true
    }
    const sessionToken = randomToken()
    await tx.insert(session).values({
      id: sha256Hex(sessionToken),
      accountId,
      credentialId: cred.id,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    })
    return { accountId, address, sessionToken, credentialId: cred.id, isNew }
  })
}

export async function signInOptions(db: Db) {
  const options = await generateAuthenticationOptions({
    rpID: env.rpId(),
    userVerification: "required",
    timeout: PASSKEY_TIMEOUT_MS,
  })
  const challengeId = await saveChallenge(db, "sign_in", options.challenge)
  return { challengeId, options }
}

export async function verifySignIn(
  db: Db,
  challengeId: string,
  response: Parameters<typeof verifyAuthenticationResponse>[0]["response"],
): Promise<SignedIn | { error: "challenge" | "unknown-passkey" | "unverified" }> {
  const expected = await takeChallenge(db, challengeId, "sign_in")
  if (!expected) return { error: "challenge" }
  const [row] = await db
    .select({ p: passkey, address: account.address })
    .from(passkey)
    .innerJoin(account, eq(account.id, passkey.accountId))
    // a device still being added can't sign in until its key is on chain (acceptance/S06.md, Codex #3)
    .where(and(eq(passkey.credentialId, response.id), eq(passkey.state, "active")))
  if (!row) return { error: "unknown-passkey" }
  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge: expected,
    expectedOrigin: env.appOrigin(),
    expectedRPID: env.rpId(),
    credential: {
      id: row.p.credentialId,
      publicKey: isoBase64URL.toBuffer(row.p.publicKey),
      counter: row.p.counter,
      ...(row.p.transports ? { transports: row.p.transports as never } : {}),
    },
    requireUserVerification: true,
  }).catch(() => null)
  if (!result?.verified) return { error: "unverified" }
  const sessionToken = randomToken()
  await db.transaction(async (tx) => {
    await tx
      .update(passkey)
      .set({ counter: result.authenticationInfo.newCounter, lastUsedAt: new Date() })
      .where(eq(passkey.credentialId, row.p.credentialId))
    await tx.insert(session).values({
      id: sha256Hex(sessionToken),
      accountId: row.p.accountId,
      credentialId: row.p.credentialId,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    })
  })
  return {
    accountId: row.p.accountId,
    address: row.address as Hex,
    sessionToken,
    credentialId: row.p.credentialId,
    isNew: false,
  }
}

export type Viewer = {
  accountId: string
  address: Hex
  recipientSalt: Hex
  contactPhone: string | null
  displayName?: string | null
  pushAskedAt?: Date | null
}

/** The signed-in account behind a session cookie, or null. */
export async function viewerFrom(db: Db, token: string | undefined | null): Promise<Viewer | null> {
  if (!token) return null
  const [row] = await db
    .select({ s: session, a: account })
    .from(session)
    .innerJoin(account, eq(account.id, session.accountId))
    .where(and(eq(session.id, sha256Hex(token)), gt(session.expiresAt, new Date())))
  if (!row) return null
  return {
    accountId: row.a.id,
    address: row.a.address as Hex,
    recipientSalt: row.a.recipientSalt as Hex,
    contactPhone: row.a.contactPhone,
    displayName: row.a.displayName,
    pushAskedAt: row.a.pushAskedAt,
  }
}

/** An account as a viewer, for work done on its behalf with a token bound to it (a statement's print). */
export async function viewerOfAccount(db: Db, accountId: string): Promise<Viewer | null> {
  const [a] = await db.select().from(account).where(eq(account.id, accountId))
  if (!a) return null
  return {
    accountId: a.id,
    address: a.address as Hex,
    recipientSalt: a.recipientSalt as Hex,
    contactPhone: a.contactPhone,
    displayName: a.displayName,
    pushAskedAt: a.pushAskedAt,
  }
}

/** The passkey a session signed in with (Settings marks "This device"). */
export async function sessionCredentialOf(
  db: Db,
  token: string | undefined | null,
): Promise<string | null> {
  if (!token) return null
  const [row] = await db
    .select({ credentialId: session.credentialId })
    .from(session)
    .where(eq(session.id, sha256Hex(token)))
  return row?.credentialId ?? null
}

export async function endSession(db: Db, token: string): Promise<void> {
  await db.delete(session).where(eq(session.id, sha256Hex(token)))
}

/** The account's passkeys, for prompt 2's allow list and the operation's key. */
/** The account's passkeys that may sign: a device still being added (`pending`) can't until `addPasskey` is mined. */
export async function passkeysOf(db: Db, accountId: string) {
  return db
    .select()
    .from(passkey)
    .where(and(eq(passkey.accountId, accountId), eq(passkey.state, "active")))
}

/**
 * A fresh Face ID from someone already signed in (Show details): the assertion must be over the saved challenge and
 * from one of this account's own passkeys. No session is made.
 */
export async function verifyFresh(
  db: Db,
  viewer: Viewer,
  challengeId: string,
  response: Parameters<typeof verifyAuthenticationResponse>[0]["response"],
): Promise<boolean> {
  const expected = await takeChallenge(db, challengeId, "sign_in")
  if (!expected) return false
  const [row] = await db
    .select({ p: passkey })
    .from(passkey)
    .where(
      and(
        eq(passkey.credentialId, response.id),
        eq(passkey.accountId, viewer.accountId),
        eq(passkey.state, "active"),
      ),
    )
  if (!row) return false
  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge: expected,
    expectedOrigin: env.appOrigin(),
    expectedRPID: env.rpId(),
    credential: {
      id: row.p.credentialId,
      publicKey: isoBase64URL.toBuffer(row.p.publicKey),
      counter: row.p.counter,
      ...(row.p.transports ? { transports: row.p.transports as never } : {}),
    },
    requireUserVerification: true,
  }).catch(() => null)
  if (!result?.verified) return false
  await db
    .update(passkey)
    .set({ counter: result.authenticationInfo.newCounter, lastUsedAt: new Date() })
    .where(eq(passkey.credentialId, row.p.credentialId))
  return true
}
