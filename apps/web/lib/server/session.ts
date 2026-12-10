import "server-only"
import { DEVICE_TTL_MS, SESSION_TTL_MS } from "@uchi/config"
import {
  type Actor,
  claimDevice,
  DEVICE_COOKIE,
  type Device,
  deviceFrom,
  makeDevice,
  SESSION_COOKIE,
  sessionCredentialOf,
  type Viewer,
  viewerFrom,
} from "@uchi/services"
import { cookies } from "next/headers"
import { db } from "./db"

export async function viewer(): Promise<Viewer | null> {
  const jar = await cookies()
  return viewerFrom(db(), jar.get(SESSION_COOKIE)?.value)
}

/** Signs this browser in; what it made signed out (its pay links) moves to the account (S04 D-S04-1). */
export async function setSession(token: string, accountId: string): Promise<void> {
  const jar = await cookies()
  const here = await deviceFrom(db(), jar.get(DEVICE_COOKIE)?.value)
  if (here) await claimDevice(db(), here.id, accountId).catch(() => 0)
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  })
}

/** The passkey this browser signed in with. */
export async function sessionCredential(): Promise<string | null> {
  return sessionCredentialOf(db(), (await cookies()).get(SESSION_COOKIE)?.value)
}

export async function sessionToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value
}

export async function clearSession(): Promise<void> {
  ;(await cookies()).delete(SESSION_COOKIE)
}

/** This browser, if it has been seen before. */
export async function currentDevice(): Promise<Device | null> {
  return deviceFrom(db(), (await cookies()).get(DEVICE_COOKIE)?.value)
}

/** This browser, made now if it's new (its cookie is httpOnly: script on the page can't read it). */
export async function deviceForWrite(): Promise<Device> {
  const here = await currentDevice()
  if (here) return here
  const { device, token } = await makeDevice(db())
  ;(await cookies()).set(DEVICE_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(DEVICE_TTL_MS / 1000),
  })
  return device
}

/** Who is asking: the account signed in here, and this browser. */
export async function actor(): Promise<Actor> {
  const [v, d] = await Promise.all([viewer(), currentDevice()])
  return { viewer: v, device: d }
}
