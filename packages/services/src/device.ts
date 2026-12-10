/**
 * A browser, known by an httpOnly cookie (acceptance/S04.md D-S04-1, as revised after the pre-mortem). Script on the
 * page can't read it, like a passkey's private key, and unlike IndexedDB it isn't evicted after seven days on WebKit
 * (Codex #7). It owns the links made signed out, holds a shared card, and is entitled to what its wallet paid.
 */
import { type Db, device, payLink } from "@uchi/db"
import { and, eq, isNull } from "drizzle-orm"
import { randomToken, sha256Hex } from "./crypto.ts"
import { notify, topics } from "./notify.ts"

export const DEVICE_COOKIE = "uchi_device"

export type Device = { id: string; accountId: string | null }

/** The device behind a cookie, or null. Seen-at is kept to the hour so a busy page doesn't write on every call. */
export async function deviceFrom(db: Db, token: string | undefined | null): Promise<Device | null> {
  if (!token) return null
  const [row] = await db
    .select()
    .from(device)
    .where(eq(device.secretHash, sha256Hex(token)))
  if (!row) return null
  if (Date.now() - row.lastSeenAt.getTime() > 3_600_000) {
    await db.update(device).set({ lastSeenAt: new Date() }).where(eq(device.id, row.id))
  }
  return { id: row.id, accountId: row.accountId }
}

/** A new device; the caller sets its cookie. */
export async function makeDevice(db: Db): Promise<{ device: Device; token: string }> {
  const token = randomToken()
  const [row] = await db
    .insert(device)
    .values({ secretHash: sha256Hex(token) })
    .returning({ id: device.id })
  if (!row) throw new Error("device not saved")
  return { device: { id: row.id, accountId: null }, token }
}

/**
 * Signing in on a device carries what it made into the account: its links become the account's, managed from any
 * device signed in to it, and the device itself no longer counts as their owner (Codex #7).
 */
export async function claimDevice(db: Db, deviceId: string, accountId: string): Promise<number> {
  const moved = await db.transaction(async (tx) => {
    await tx.update(device).set({ accountId }).where(eq(device.id, deviceId))
    return tx
      .update(payLink)
      .set({ ownerAccountId: accountId, ownerDeviceId: null })
      .where(and(eq(payLink.ownerDeviceId, deviceId), isNull(payLink.ownerAccountId)))
      .returning({ id: payLink.id })
  })
  if (moved.length > 0) await notify(db, topics.account(accountId))
  return moved.length
}
