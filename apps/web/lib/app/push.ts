"use client"
/**
 * Web push in this browser (acceptance/S06.md D-S06-15): the service worker `/sw.js`, the permission, and one
 * subscription saved for the account. Asked only when the person presses Turn on (Settings, or the offer after the
 * first delivery or purchase), never on arrival. An iPhone gets push only from Uchi added to its Home Screen.
 */
import { useSyncExternalStore } from "react"
import { api } from "./client"

export type PushState = "on" | "off" | "denied" | "unsupported" | "needs-home-screen"

const never = () => () => undefined

function isIos(): boolean {
  const ua = navigator.userAgent
  return /iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
}

function standalone(): boolean {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

/** What this browser can do, before asking anything. */
export function pushSupport(): Exclude<PushState, "on" | "off"> | "ok" {
  if (typeof window === "undefined") return "unsupported"
  const has = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window
  if (isIos() && !standalone()) return "needs-home-screen"
  if (!has) return "unsupported"
  if (Notification.permission === "denied") return "denied"
  return "ok"
}

/** The support check for rendering: "unsupported" on the server and while hydrating, the browser's own after. */
export function usePushSupport() {
  return useSyncExternalStore(never, pushSupport, () => "unsupported" as const)
}

/** Is this browser subscribed now? */
export async function pushIsOn(): Promise<boolean> {
  if (pushSupport() !== "ok") return false
  const reg = await navigator.serviceWorker.getRegistration("/")
  return !!(await reg?.pushManager.getSubscription())
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4)
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

/** Turn on: register the worker, ask the permission, subscribe and save it for the account. */
export async function turnOnPush(): Promise<PushState | "failed"> {
  const support = pushSupport()
  if (support !== "ok") return support
  try {
    const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" })
    const perm = await Notification.requestPermission()
    if (perm !== "granted") return perm === "denied" ? "denied" : "off"
    const { publicKey } = await api.pushKey()
    if (!publicKey) return "failed"
    await navigator.serviceWorker.ready
    const sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(publicKey),
      }))
    const json = sub.toJSON()
    if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) return "failed"
    await api.pushSave({
      endpoint: json.endpoint,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    })
    return "on"
  } catch {
    return "failed"
  }
}

/** Turn off in this browser: unsubscribe and forget the subscription. */
export async function turnOffPush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration("/")
  const sub = await reg?.pushManager.getSubscription()
  if (!sub) return
  await fetch("/api/push", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ endpoint: sub.endpoint }),
    credentials: "same-origin",
  }).catch(() => undefined)
  await sub.unsubscribe().catch(() => undefined)
}
