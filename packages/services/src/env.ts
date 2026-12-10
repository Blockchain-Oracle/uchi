/**
 * Everything a server process reads from its environment. Keys are read only by the process that uses them (web:
 * quoter, paymaster signer, relayer; worker: fulfiller, refunder, treasury, settlement) and never logged.
 */
import { APP_ORIGIN, WEBAUTHN_RP_ID } from "@uchi/config"
import type { Hex } from "viem"

const read = (name: string): string | undefined => {
  const v = process.env[name]
  return v === undefined || v === "" ? undefined : v
}

export function need(name: string): string {
  const v = read(name)
  if (!v) throw new Error(`${name} is not set`)
  return v
}

export const env = {
  databaseUrl: () => need("DATABASE_URL"),
  /** The passkey domain and the one origin allowed to use it (acceptance/S02.md D-S02-2). */
  rpId: () => read("WEBAUTHN_RP_ID") ?? WEBAUTHN_RP_ID,
  appOrigin: () => read("APP_ORIGIN") ?? APP_ORIGIN,
  /** Where the public receipt lives (the site's origin). */
  siteOrigin: () => read("SITE_ORIGIN") ?? "https://uchipay.xyz",
  secretsKey: () => need("SECRETS_KEY"),
  rpcUrl: () => read("AEVUM_RPC_URL"),
  operatorEmail: () => read("OPERATOR_EMAIL"),
  resendKey: () => read("RESEND_API_KEY"),
  /** Web push (acceptance/S06.md D-S06-15): the public key goes to browsers; the private key signs only in the worker. */
  vapidPublic: () => read("VAPID_PUBLIC_KEY"),
  vapidPrivate: () => read("VAPID_PRIVATE_KEY"),
  key: (
    role:
      | "QUOTER"
      | "PAYMASTER_SIGNER"
      | "RELAYER"
      | "FULFILLER"
      | "REFUNDER"
      | "TREASURY"
      | "SETTLEMENT"
      | "CARD_SETTLER",
  ) => need(`${role}_KEY`) as Hex,
}
