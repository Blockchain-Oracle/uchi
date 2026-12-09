import "server-only"
import { SESSION_TTL_MS } from "@uchi/config"
import { SESSION_COOKIE, type Viewer, viewerFrom } from "@uchi/services"
import { cookies } from "next/headers"
import { db } from "./db"

export async function viewer(): Promise<Viewer | null> {
  const jar = await cookies()
  return viewerFrom(db(), jar.get(SESSION_COOKIE)?.value)
}

export async function setSession(token: string): Promise<void> {
  const jar = await cookies()
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  })
}

export async function sessionToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value
}

export async function clearSession(): Promise<void> {
  ;(await cookies()).delete(SESSION_COOKIE)
}
