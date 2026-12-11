/**
 * Every address Uchi answers on. The passkey domain (`WEBAUTHN_RP_ID`) is the apex and never changes:
 * every passkey is an on-chain signer of its account.
 */
export const APEX_DOMAIN = "uchipay.xyz"
export const WEBAUTHN_RP_ID = APEX_DOMAIN

export const HOSTS = {
  site: APEX_DOMAIN,
  www: `www.${APEX_DOMAIN}`,
  app: `app.${APEX_DOMAIN}`,
  mcp: `mcp.${APEX_DOMAIN}`,
  docs: `docs.${APEX_DOMAIN}`,
} as const

export type HostRole = keyof typeof HOSTS

export const SITE_ORIGIN = `https://${HOSTS.site}`
export const APP_ORIGIN = `https://${HOSTS.app}`
export const MCP_ORIGIN = `https://${HOSTS.mcp}`
export const DOCS_ORIGIN = `https://${HOSTS.docs}`

/** Which role a request's Host header belongs to; unknown hosts (sslip, localhost) are the site. */
export function hostRole(host: string | null | undefined): HostRole {
  const name = (host ?? "").toLowerCase().split(":")[0] ?? ""
  for (const [role, value] of Object.entries(HOSTS) as [HostRole, string][]) {
    if (name === value) return role
  }
  return "site"
}

/** The phone app (S09) shares the passkey domain: these ids go into the association files. */
export const APPLE_TEAM_ID = "86C6ZFJ6V6"
export const IOS_BUNDLE_ID = "xyz.uchipay.app"
export const ANDROID_PACKAGE = "xyz.uchipay.app"
/** The Android app's signing-certificate fingerprints; set when its signing key is made (S09). */
export const ANDROID_CERT_SHA256: readonly string[] = []

/** The public source code (the docs' GitHub links, the README). */
export const REPO_URL = "https://github.com/Blockchain-Oracle/uchi"

/** Where "Get help" writes to. */
export const SUPPORT_EMAIL = `help@${APEX_DOMAIN}`
