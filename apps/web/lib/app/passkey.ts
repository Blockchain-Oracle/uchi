"use client"
/**
 * Passkeys in the browser (acceptance/S02.md D-S02-3): make the account, sign in, and sign a payment's hash. A
 * cancelled prompt is its own outcome ("Nothing was sent"), never an error.
 */
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  WebAuthnError,
} from "@simplewebauthn/browser"
import { t } from "@uchi/i18n"
import { useSyncExternalStore } from "react"
import { api } from "./client"

export type PasskeyOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; reason: "cancelled" | "unsupported" | "failed" }

export const passkeysWork = () => typeof window !== "undefined" && browserSupportsWebAuthn()

/** "Face ID" on Apple devices, "your passkey" elsewhere (DESIGN.md § Voice). */
type Method = "iphone" | "mac" | "other"

function methodOf(): Method {
  if (typeof navigator === "undefined") return "other"
  const ua = navigator.userAgent
  if (/iPhone|iPad/.test(ua)) return "iphone"
  // iPadOS asks for desktop sites with a Mac's user agent; a Mac has no touch screen
  if (/Macintosh|Mac OS X/.test(ua)) return navigator.maxTouchPoints > 1 ? "iphone" : "mac"
  return "other"
}

/** What the passkey prompt is called here: Face ID on an iPhone, Touch ID on a Mac, else "your passkey". */
export function methodName(title = false): string {
  const m = methodOf()
  if (m === "iphone") return t(title ? "method.appleTitle" : "method.apple")
  if (m === "mac") return t(title ? "method.macTitle" : "method.mac")
  return t(title ? "method.otherTitle" : "method.other")
}

const never = () => () => undefined

/**
 * The method's name for rendering: the general words on the server and during hydration, the device's own once in
 * the browser, so the two renders agree.
 */
export function useMethodName(title = false): string {
  return useSyncExternalStore(
    never,
    () => methodName(title),
    () => t(title ? "method.otherTitle" : "method.other"),
  )
}

/** The device's method, for its glyph: "other" on the server and during hydration, like the name. */
export function useMethodKind(): ReturnType<typeof methodOf> {
  return useSyncExternalStore(never, methodOf, () => "other")
}

function why(e: unknown): "cancelled" | "failed" {
  if (e instanceof WebAuthnError && e.code === "ERROR_CEREMONY_ABORTED") return "cancelled"
  if (e instanceof Error && (e.name === "NotAllowedError" || e.name === "AbortError"))
    return "cancelled"
  return "failed"
}

async function attempt<T>(run: () => Promise<T>): Promise<PasskeyOutcome<T>> {
  if (!passkeysWork()) return { ok: false, reason: "unsupported" }
  try {
    return { ok: true, value: await run() }
  } catch (e) {
    return { ok: false, reason: why(e) }
  }
}

/** Prompt 1: a new passkey becomes the account; the server opens a session and reserves the starter dollars. */
export const createAccount = () =>
  attempt(async () => {
    const { challengeId, options } = await api.registerOptions()
    const response = await startRegistration({ optionsJSON: options as never })
    return api.registerVerify(challengeId, response)
  })

export const signIn = () =>
  attempt(async () => {
    const { challengeId, options } = await api.signInOptions()
    const response = await startAuthentication({ optionsJSON: options as never })
    return api.signInVerify(challengeId, response)
  })

/**
 * A new device joins an account (acceptance/S06.md D-S06-11): a passkey made here for that account, kept waiting
 * until a device already on it adds it on Aevum.
 */
export const joinAccount = (code: string) =>
  attempt(async () => {
    const o = await api.joinOptions(code)
    if (o.kind === "condition") return o
    const response = await startRegistration({ optionsJSON: o.options as never })
    return api.joinVerify({ code, challengeId: o.challengeId, response, deviceName: "" })
  })

/** Prompt 2: the passkey signs the operation's hash; the server checks it and sends it. */
export const signHash = (p: { challenge: string; credentialIds: string[]; rpId: string }) =>
  attempt(() =>
    startAuthentication({
      optionsJSON: {
        challenge: p.challenge,
        rpId: p.rpId,
        allowCredentials: p.credentialIds.map((id) => ({ id, type: "public-key" })),
        userVerification: "required",
        timeout: 60_000,
      },
    }),
  )
