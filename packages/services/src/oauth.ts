/**
 * Uchi as its own OAuth 2.1 authorization server for its MCP endpoint (acceptance/S05.md D-S05-1, D-S05-2, Codex #2,
 * #12). Who the app is (a client metadata document fetched only from Claude's and ChatGPT's hosts, or a registered
 * app shown as unverified), single-use PKCE S256 codes bound to one resource, rotating refresh tokens, revoke.
 * The sign-in is the person's Uchi session on /connect; only hashes of codes and tokens are stored.
 */
import { createHash, randomBytes } from "node:crypto"
import { AGENT_SCOPES, type AgentScope, MCP_ENDPOINT, OAUTH } from "@uchi/config"
import { type Db, oauthClient, oauthGrant, oauthRequest, oauthToken } from "@uchi/db"
import { and, eq, gt, isNull, lt, notExists, or } from "drizzle-orm"
import { env } from "./env.ts"

export const newSecret = (prefix: "uchi_at" | "uchi_rt" | "uchi_code") =>
  `${prefix}_${randomBytes(32).toString("base64url")}`
export const hashSecret = (secret: string) => createHash("sha256").update(secret).digest("hex")
const pkceS256 = (verifier: string) => createHash("sha256").update(verifier).digest("base64url")

// ------------------------------------------------------------------ where we are

/** The issuer: the app's own origin, where passkeys and the session live. */
export const oauthIssuer = () => env.appOrigin()
/** The resource every token is issued for: what people paste into their AI app. */
export const mcpResource = () => process.env.MCP_ENDPOINT ?? MCP_ENDPOINT

/** One resource check for authorize and token: ours, ignoring one trailing slash (RFC 8707). */
export function isOurResource(value: string): boolean {
  const strip = (s: string) => s.replace(/\/$/, "")
  return strip(value) === strip(mcpResource())
}

/** RFC 8414 server metadata. */
export function authorizationServerMetadata() {
  const origin = oauthIssuer()
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    registration_endpoint: `${origin}/api/oauth/register`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [...AGENT_SCOPES],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  }
}

/** RFC 9728 resource metadata, served on the MCP host. */
export function protectedResourceMetadata() {
  return {
    resource: mcpResource(),
    authorization_servers: [oauthIssuer()],
    scopes_supported: [...AGENT_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "Uchi",
    resource_documentation: new URL(mcpResource()).origin,
  }
}

export const resourceMetadataUrl = () => {
  const r = new URL(mcpResource())
  return `${r.origin}/.well-known/oauth-protected-resource${r.pathname.replace(/\/$/, "")}`
}

// ------------------------------------------------------------------ who is asking

export type OAuthClient = {
  clientId: string
  kind: "cimd" | "dcr"
  name: string | null
  redirectUris: string[]
}

const LOOPBACK = new Set(["127.0.0.1", "[::1]", "localhost"])
const isLoopback = (url: URL) => url.protocol === "http:" && LOOPBACK.has(url.hostname)

/** The trusted company a host belongs to (exact hosts only: anyone's subdomain doesn't count). */
function hostGroup(hostname: string): readonly string[] | null {
  const groups: readonly (readonly string[])[] = OAUTH.cimdHostGroups
  return groups.find((g) => g.includes(hostname)) ?? null
}

/** A self-given app name with nothing that could make it pose as a checked one: no brackets, no direction tricks. */
function cleanName(value: unknown, fallback: string): string {
  const name =
    typeof value === "string"
      ? value
          // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this strips
          .replace(/[\u0000-\u001f‎‏‪-‮⁦-⁩<>()[\]{}]/g, "")
          .replace(/\s+/g, " ")
          .trim()
      : ""
  return (name || fallback).slice(0, 40)
}

function validRedirect(uri: string): boolean {
  if (uri.length > 500) return false
  try {
    const url = new URL(uri)
    if (url.hash || url.username || url.password) return false
    return url.protocol === "https:" || isLoopback(url)
  } catch {
    return false
  }
}

/** Reads at most `max` bytes of a body; null when it is longer. */
async function readCapped(response: Response, max: number): Promise<string | null> {
  const reader = response.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}

/** A client metadata document, fetched the careful way: trusted hosts, no redirects, small, quick. */
export async function fetchClientDocument(
  clientId: string,
  fetcher: typeof fetch = fetch,
): Promise<OAuthClient | null> {
  let url: URL
  try {
    url = new URL(clientId)
  } catch {
    return null
  }
  if (
    url.protocol !== "https:" ||
    url.pathname === "/" ||
    url.hash ||
    url.username ||
    url.password ||
    url.port
  )
    return null
  const group = hostGroup(url.hostname)
  if (!group) return null
  const response = await fetcher(url, {
    redirect: "manual",
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(OAUTH.cimdTimeoutMs),
  }).catch(() => null)
  if (
    !response ||
    response.status !== 200 ||
    !(response.headers.get("content-type") ?? "").includes("application/json")
  )
    return null
  const text = await readCapped(response, OAUTH.cimdMaxBytes).catch(() => null)
  if (!text) return null
  let doc: Record<string, unknown>
  try {
    doc = JSON.parse(text)
  } catch {
    return null
  }
  if (doc.client_id !== clientId || "client_secret" in doc) return null
  const redirects = Array.isArray(doc.redirect_uris)
    ? doc.redirect_uris.filter((u): u is string => typeof u === "string")
    : []
  if (redirects.length === 0 || !redirects.every(validRedirect)) return null
  // codes only ever go back to the same company's sites or to the person's own computer
  if (!redirects.every((u) => isLoopback(new URL(u)) || group.includes(new URL(u).hostname)))
    return null
  // public clients only (PKCE, no secret)
  const methods = Array.isArray(doc.token_endpoint_auth_methods_supported)
    ? doc.token_endpoint_auth_methods_supported
    : [typeof doc.token_endpoint_auth_method === "string" ? doc.token_endpoint_auth_method : "none"]
  if (!methods.includes("none")) return null
  return {
    clientId,
    kind: "cimd",
    name: cleanName(doc.client_name, url.hostname),
    redirectUris: redirects,
  }
}

export async function resolveClient(db: Db, clientId: string): Promise<OAuthClient | null> {
  if (!clientId || clientId.length > 512) return null
  const [row] = await db.select().from(oauthClient).where(eq(oauthClient.clientId, clientId))
  if (row?.kind === "dcr")
    return { clientId, kind: "dcr", name: row.name, redirectUris: row.redirectUris }
  if (!clientId.startsWith("https://")) return null
  const fresh = row?.fetchedAt && Date.now() - row.fetchedAt.getTime() < OAUTH.cimdCacheMs
  if (row && fresh)
    return { clientId, kind: "cimd", name: row.name, redirectUris: row.redirectUris }
  const fetched = await fetchClientDocument(clientId)
  if (!fetched)
    return row ? { clientId, kind: "cimd", name: row.name, redirectUris: row.redirectUris } : null
  await db
    .insert(oauthClient)
    .values({
      clientId,
      kind: "cimd",
      name: fetched.name,
      redirectUris: fetched.redirectUris,
      fetchedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: oauthClient.clientId,
      set: { name: fetched.name, redirectUris: fetched.redirectUris, fetchedAt: new Date() },
    })
  return fetched
}

/** Exact match, except that a loopback address (an app on the person's own computer) may use any port. */
export function redirectAllowed(client: OAuthClient, requested: string): boolean {
  if (client.redirectUris.includes(requested)) return true
  let r: URL
  try {
    r = new URL(requested)
  } catch {
    return false
  }
  if (!isLoopback(r)) return false
  return client.redirectUris.some((uri) => {
    try {
      const x = new URL(uri)
      return (
        x.protocol === r.protocol &&
        x.hostname === r.hostname &&
        x.pathname === r.pathname &&
        x.search === r.search
      )
    } catch {
      return false
    }
  })
}

/** The app's short name for sentences ("Claude"), and the label that says how sure we are of it. */
export function clientNames(client: OAuthClient): {
  appName: string
  label: string
  verified: boolean
} {
  if (client.kind === "cimd") {
    const host = new URL(client.clientId).hostname.replace(/^www\./, "")
    // the label is the host the app's document came from; the page says "checked by Uchi" beside it
    return { appName: client.name ?? host, label: host, verified: true }
  }
  // a registered app names itself: the page says so beside its name, and never draws a known app's logo for it
  const appName = client.name ?? "AI app"
  return { appName, label: appName, verified: false }
}

/** RFC 7591 registration, for apps that don't publish a metadata document. Public clients only. */
export async function registerClient(
  db: Db,
  body: Record<string, unknown>,
): Promise<{ ok: true; client: OAuthClient } | { ok: false; error: string; description: string }> {
  const redirects = Array.isArray(body.redirect_uris)
    ? body.redirect_uris.filter((u): u is string => typeof u === "string")
    : []
  if (redirects.length === 0 || redirects.length > 5 || !redirects.every(validRedirect)) {
    return {
      ok: false,
      error: "invalid_redirect_uri",
      description: "redirect_uris must be https, or http on localhost",
    }
  }
  const method = body.token_endpoint_auth_method ?? "none"
  if (method !== "none") {
    return {
      ok: false,
      error: "invalid_client_metadata",
      description: "Only public clients (token_endpoint_auth_method none) are supported",
    }
  }
  const client: OAuthClient = {
    clientId: `dcr_${randomBytes(18).toString("base64url")}`,
    kind: "dcr",
    name: cleanName(body.client_name, "An app"),
    redirectUris: redirects,
  }
  await db
    .insert(oauthClient)
    .values({ clientId: client.clientId, kind: "dcr", name: client.name, redirectUris: redirects })
  return { ok: true, client }
}

// ------------------------------------------------------------------ /oauth/authorize

export type AuthorizeOutcome =
  | { kind: "page_error"; reason: "unknown_app" | "bad_redirect" | "bad_request" }
  | { kind: "redirect"; url: string }
  | { kind: "consent"; requestId: string }

/** The cookie that ties a sign-in request to the browser that started it (Codex #2). */
export const consentCookie = (requestId: string) => `uchi_oauth_${requestId.slice(0, 8)}`

/** Where the app hears the decision: its redirect URI with the code (or error), the state and `iss` (RFC 9207). */
function redirectTo(
  r: { redirectUri: string; state: string | null },
  params: Record<string, string>,
): string {
  const to = new URL(r.redirectUri)
  for (const [k, v] of Object.entries(params)) to.searchParams.set(k, v)
  if (r.state) to.searchParams.set("state", r.state)
  to.searchParams.set("iss", oauthIssuer())
  return to.href
}

/**
 * Checked in the order the spec asks: who the app is and where it wants the answer first (if either is wrong, nobody
 * is redirected anywhere; our page explains), then everything else (answered to the app).
 */
export async function startAuthorization(
  db: Db,
  params: URLSearchParams,
): Promise<AuthorizeOutcome> {
  const client = await resolveClient(db, params.get("client_id") ?? "")
  if (!client) return { kind: "page_error", reason: "unknown_app" }
  const redirectUri = params.get("redirect_uri") ?? ""
  if (!redirectUri || !redirectAllowed(client, redirectUri))
    return { kind: "page_error", reason: "bad_redirect" }
  const state = params.get("state")
  // errors go back to a checked app; a registered one leaves Uchi only after the person chose to, so a crafted link
  // can't bounce visitors to wherever it registered
  const back = (error: string, description: string): AuthorizeOutcome =>
    client.kind === "cimd"
      ? {
          kind: "redirect",
          url: redirectTo({ redirectUri, state }, { error, error_description: description }),
        }
      : { kind: "page_error", reason: "bad_request" }
  if (params.get("response_type") !== "code")
    return back("unsupported_response_type", "Only response_type=code is supported")
  const challenge = params.get("code_challenge") ?? ""
  if (params.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(challenge))
    return back("invalid_request", "PKCE with S256 is required")
  const resource = params.get("resource")
  if (resource !== null && !isOurResource(resource))
    return back("invalid_target", "Tokens are only issued for Uchi's MCP endpoint")
  const names = clientNames(client)
  const [row] = await db
    .insert(oauthRequest)
    .values({
      clientId: client.clientId,
      clientLabel: names.label,
      verified: names.verified,
      redirectUri,
      state,
      codeChallenge: challenge,
      resource: mcpResource(),
      expiresAt: new Date(Date.now() + OAUTH.requestTtlMs),
    })
    .returning({ id: oauthRequest.id })
  if (!row) throw new Error("request not saved")
  return { kind: "consent", requestId: row.id }
}

export type RequestRow = typeof oauthRequest.$inferSelect

/** A sign-in still waiting for a decision. */
export async function pendingRequest(db: Db, id: string): Promise<RequestRow | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null
  const [row] = await db
    .select()
    .from(oauthRequest)
    .where(
      and(
        eq(oauthRequest.id, id),
        isNull(oauthRequest.approvedAt),
        gt(oauthRequest.expiresAt, new Date()),
      ),
    )
  return row ?? null
}

/**
 * The first account to decide is written on the request; another account can't take it over (Codex #2). Returns
 * false when the request belongs to someone else.
 */
export async function bindRequest(db: Db, requestId: string, accountId: string): Promise<boolean> {
  const [row] = await db
    .update(oauthRequest)
    .set({ accountId })
    .where(
      and(
        eq(oauthRequest.id, requestId),
        isNull(oauthRequest.approvedAt),
        or(isNull(oauthRequest.accountId), eq(oauthRequest.accountId, accountId)),
      ),
    )
    .returning({ id: oauthRequest.id })
  return !!row
}

/** The person said yes: a one-time code for the grant, good for 60 s from now (after the chain, Codex #3). */
export async function issueCode(
  db: Db,
  requestId: string,
  accountId: string,
  grantId: string,
  scopes: readonly string[],
): Promise<string | null> {
  const request = await pendingRequest(db, requestId)
  if (!request || (request.accountId && request.accountId !== accountId)) return null
  const code = newSecret("uchi_code")
  const [done] = await db
    .update(oauthRequest)
    .set({
      accountId,
      grantId,
      scopes: [...scopes],
      codeHash: hashSecret(code),
      approvedAt: new Date(),
      expiresAt: new Date(Date.now() + OAUTH.codeTtlMs),
    })
    .where(and(eq(oauthRequest.id, requestId), isNull(oauthRequest.approvedAt)))
    .returning({ id: oauthRequest.id })
  if (!done) return null
  return redirectTo(request, { code })
}

export async function denyRequest(db: Db, requestId: string): Promise<string | null> {
  const request = await pendingRequest(db, requestId)
  if (!request) return null
  await db.update(oauthRequest).set({ expiresAt: new Date() }).where(eq(oauthRequest.id, requestId))
  return redirectTo(request, {
    error: "access_denied",
    error_description: "The account owner said not now",
  })
}

// ------------------------------------------------------------------ tokens

export type TokenResponse = {
  access_token: string
  token_type: "Bearer"
  expires_in: number
  refresh_token: string
  scope: string
}

async function issueTokens(db: Db, grantId: string, scopes: string[]): Promise<TokenResponse> {
  const access = newSecret("uchi_at")
  const refresh = newSecret("uchi_rt")
  const now = Date.now()
  await db.insert(oauthToken).values([
    {
      tokenHash: hashSecret(access),
      grantId,
      kind: "access",
      expiresAt: new Date(now + OAUTH.accessTtlMs),
    },
    {
      tokenHash: hashSecret(refresh),
      grantId,
      kind: "refresh",
      expiresAt: new Date(now + OAUTH.refreshTtlMs),
    },
  ])
  return {
    access_token: access,
    token_type: "Bearer",
    expires_in: Math.floor(OAUTH.accessTtlMs / 1000),
    refresh_token: refresh,
    scope: scopes.join(" "),
  }
}

/**
 * Ends a grant's sign-in: the grant and every token. What it may spend on chain is ended by the caller
 * (`endGrant` in agents.ts), which also stops its allowance.
 */
export async function revokeGrantTokens(db: Db, grantId: string): Promise<void> {
  const now = new Date()
  await db
    .update(oauthGrant)
    .set({ revokedAt: now })
    .where(and(eq(oauthGrant.id, grantId), isNull(oauthGrant.revokedAt)))
  await db
    .update(oauthToken)
    .set({ revokedAt: now })
    .where(and(eq(oauthToken.grantId, grantId), isNull(oauthToken.revokedAt)))
}

type Exchange =
  | { ok: true; tokens: TokenResponse }
  | { ok: false; error: "invalid_grant" | "invalid_target"; leaked?: string }

/**
 * authorization_code: single use, bound to the app, its redirect, the PKCE verifier and our resource. A code used
 * twice may have leaked: the grant it opened is named in `leaked` for the caller to end (RFC 6749 §4.1.2).
 */
export async function exchangeCode(
  db: Db,
  input: {
    code: string
    clientId: string
    redirectUri: string
    codeVerifier: string
    resource: string | null
  },
): Promise<Exchange> {
  const codeHash = hashSecret(input.code)
  const [request] = await db
    .update(oauthRequest)
    .set({ usedAt: new Date() })
    .where(and(eq(oauthRequest.codeHash, codeHash), isNull(oauthRequest.usedAt)))
    .returning()
  if (!request) {
    const [used] = await db
      .select({ grantId: oauthRequest.grantId })
      .from(oauthRequest)
      .where(eq(oauthRequest.codeHash, codeHash))
    return used?.grantId
      ? { ok: false, error: "invalid_grant", leaked: used.grantId }
      : { ok: false, error: "invalid_grant" }
  }
  if (input.resource !== null && !isOurResource(input.resource))
    return { ok: false, error: "invalid_target" }
  const good =
    request.expiresAt.getTime() > Date.now() &&
    request.approvedAt !== null &&
    request.grantId !== null &&
    request.clientId === input.clientId &&
    request.redirectUri === input.redirectUri &&
    input.codeVerifier.length >= 43 &&
    input.codeVerifier.length <= 128 &&
    pkceS256(input.codeVerifier) === request.codeChallenge
  if (!good || !request.grantId) return { ok: false, error: "invalid_grant" }
  const [grant] = await db
    .select()
    .from(oauthGrant)
    .where(and(eq(oauthGrant.id, request.grantId), isNull(oauthGrant.revokedAt)))
  if (!grant) return { ok: false, error: "invalid_grant" }
  return { ok: true, tokens: await issueTokens(db, grant.id, grant.scopes) }
}

/**
 * refresh_token: rotates every time. Two refreshes of one token inside the grace are a race (both get tokens); a
 * later reuse means it leaked and the grant is named in `leaked` (RFC 9700 §4.14.2, Codex #12).
 */
export async function refreshTokens(
  db: Db,
  input: { refreshToken: string; clientId: string | null },
): Promise<Exchange> {
  const [row] = await db
    .select({ token: oauthToken, grant: oauthGrant })
    .from(oauthToken)
    .innerJoin(oauthGrant, eq(oauthGrant.id, oauthToken.grantId))
    .where(
      and(eq(oauthToken.tokenHash, hashSecret(input.refreshToken)), eq(oauthToken.kind, "refresh")),
    )
  if (
    !row ||
    row.token.revokedAt ||
    row.grant.revokedAt ||
    row.token.expiresAt.getTime() <= Date.now()
  ) {
    return { ok: false, error: "invalid_grant" }
  }
  if (input.clientId !== null && input.clientId !== row.grant.clientId)
    return { ok: false, error: "invalid_grant" }
  const [rotated] = await db
    .update(oauthToken)
    .set({ rotatedAt: new Date() })
    .where(and(eq(oauthToken.tokenHash, row.token.tokenHash), isNull(oauthToken.rotatedAt)))
    .returning({ hash: oauthToken.tokenHash })
  if (!rotated) {
    const race =
      row.token.rotatedAt && Date.now() - row.token.rotatedAt.getTime() < OAUTH.refreshReuseGraceMs
    if (!race) return { ok: false, error: "invalid_grant", leaked: row.grant.id }
  }
  return { ok: true, tokens: await issueTokens(db, row.grant.id, row.grant.scopes) }
}

/** RFC 7009: revoking a refresh token ends the sign-in; an access token ends that token. Unknown is fine. */
export async function revokeToken(db: Db, token: string): Promise<{ endedGrant: string | null }> {
  const [row] = await db
    .select()
    .from(oauthToken)
    .where(eq(oauthToken.tokenHash, hashSecret(token)))
  if (!row) return { endedGrant: null }
  if (row.kind === "refresh") {
    await revokeGrantTokens(db, row.grantId)
    return { endedGrant: row.grantId }
  }
  await db
    .update(oauthToken)
    .set({ revokedAt: new Date() })
    .where(eq(oauthToken.tokenHash, row.tokenHash))
  return { endedGrant: null }
}

export type GrantAuth = {
  grantId: string
  accountId: string
  clientId: string
  appName: string
  scopes: AgentScope[]
  expiresAt: number
  resource: string
}

/** A bearer token for the MCP route: the grant behind it, or null. */
export async function verifyAccessToken(db: Db, token: string): Promise<GrantAuth | null> {
  if (!token.startsWith("uchi_at_") || token.length > 100) return null
  const [row] = await db
    .select({ token: oauthToken, grant: oauthGrant })
    .from(oauthToken)
    .innerJoin(oauthGrant, eq(oauthGrant.id, oauthToken.grantId))
    .where(
      and(
        eq(oauthToken.tokenHash, hashSecret(token)),
        eq(oauthToken.kind, "access"),
        isNull(oauthToken.revokedAt),
        isNull(oauthGrant.revokedAt),
        gt(oauthToken.expiresAt, new Date()),
      ),
    )
  if (!row) return null
  // when the app was last used, at most once a minute
  if (!row.grant.lastUsedAt || Date.now() - row.grant.lastUsedAt.getTime() > 60_000) {
    void db
      .update(oauthGrant)
      .set({ lastUsedAt: new Date() })
      .where(eq(oauthGrant.id, row.grant.id))
      .catch(() => undefined)
  }
  return {
    grantId: row.grant.id,
    accountId: row.grant.accountId,
    clientId: row.grant.clientId,
    appName: row.grant.appName,
    scopes: row.grant.scopes.filter((s): s is AgentScope =>
      (AGENT_SCOPES as readonly string[]).includes(s),
    ),
    expiresAt: Math.floor(row.token.expiresAt.getTime() / 1000),
    resource: row.grant.resource,
  }
}

/** Old requests, dead tokens and registered apps nobody connected (the worker's daily tidy). */
export async function purgeOAuth(db: Db): Promise<void> {
  const dayAgo = new Date(Date.now() - 86_400_000)
  await db.delete(oauthRequest).where(lt(oauthRequest.expiresAt, dayAgo))
  await db
    .delete(oauthToken)
    .where(or(lt(oauthToken.expiresAt, dayAgo), lt(oauthToken.revokedAt, dayAgo)))
  await db
    .delete(oauthClient)
    .where(
      and(
        eq(oauthClient.kind, "dcr"),
        lt(oauthClient.createdAt, new Date(Date.now() - OAUTH.unusedClientMs)),
        notExists(
          db
            .select({ id: oauthGrant.id })
            .from(oauthGrant)
            .where(eq(oauthGrant.clientId, oauthClient.clientId)),
        ),
      ),
    )
}
