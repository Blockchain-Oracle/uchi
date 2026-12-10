/**
 * AI apps (acceptance/S05.md): sign-in, the allowance's bounds, the agent keys, the MCP endpoint's limits.
 */
import { MCP_ORIGIN } from "./hosts.ts"

const SECOND = 1_000
const MINUTE = 60 * SECOND
const DAY = 24 * 60 * MINUTE

/** Agent keys: child `grant.keyIndex` of this path from the worker's agent master (the card keys use 7'). */
export const AGENT_KEYS_PATH = "m/44'/60'/8'"

/** What an AI app's token can do (D-S05-2). A read-only connection gets `read` alone. */
export const AGENT_SCOPES = ["read", "pay", "stop"] as const
export type AgentScope = (typeof AGENT_SCOPES)[number]

/** The MCP endpoint people paste into their AI app, and the resource every token is issued for. */
export const MCP_PATH = "/mcp"
export const MCP_ENDPOINT = `${MCP_ORIGIN}${MCP_PATH}`

export const OAUTH = {
  /** A sign-in left open on /connect. */
  requestTtlMs: 30 * MINUTE,
  /** A code is good once, this long. */
  codeTtlMs: 60 * SECOND,
  accessTtlMs: 60 * MINUTE,
  refreshTtlMs: 30 * DAY,
  /** Two refreshes of one token this close together are a race, not a leak. */
  refreshReuseGraceMs: 10 * SECOND,
  /** Client metadata documents: fetched only from these companies' hosts, small and quick, kept a day. */
  cimdHostGroups: [
    ["claude.ai", "claude.com", "www.claude.ai", "www.claude.com", "api.anthropic.com"],
    ["chatgpt.com", "chat.openai.com", "openai.com", "platform.openai.com"],
  ],
  cimdTimeoutMs: 3 * SECOND,
  cimdMaxBytes: 64 * 1024,
  cimdCacheMs: DAY,
  /** Sign-ins started (and token calls) per IP per minute. */
  requestsPerIpPerMinute: 20,
  /** Apps registering themselves (RFC 7591) per IP per hour. */
  registrationsPerIpPerHour: 10,
  /** A registered app nobody connected is forgotten after this long. */
  unusedClientMs: 7 * DAY,
} as const

/** An AI app's quote stays good this long: a person may approve the tool call slowly (D-S05-6). */
export const AGENT_QUOTE_TTL_MS = 10 * MINUTE
/** `pay_bill` waits this long for the chain before answering with the card, which keeps following. */
export const AGENT_PAY_WAIT_MS = 20 * SECOND
/** The longest an allowance may run, as a card's. */
export const AGENT_MAX_DAYS = 90
/** A bill an AI app may pay: the most chosen per allowance (the proof grows with the tree). */
export const AGENT_MAX_BILLS = 16
/** Words an AI app may give as the reason for a payment or purchase. */
export const AGENT_REASON_MAX = 80
/** A shop's name as the AI app gives it. */
export const AGENT_SHOP_MAX = 40

/** Mined refusals cost gas: these many per allowance per Lagos day, and for everyone (D-S05-7). */
export const AGENT_REFUSALS_PER_DAY = 3
export const AGENT_REFUSALS_ALL_PER_DAY = 40
/** Enough gas for `payBillWithSig` with a proof of a few levels (the walk measured about 330k). */
export const AGENT_PAY_GAS = 600_000n
/** `revokeAsSpender`. */
export const AGENT_REVOKE_GAS = 150_000n

/** The MCP endpoint's rate limits (per minute). Status polls from an open card have their own bucket. */
export const MCP_LIMITS = {
  perIp: 120,
  perGrant: 60,
  statusPerCaller: 120,
} as const

/**
 * `card_purchase` on the test network: each kind of shop the AI app may name, as the card network's code the issuer's
 * simulator sends (the same path as Try the card). Index = the kind's bit (0 subscriptions … 4 everything else).
 */
export const AGENT_SHOP_CODES = ["5815", "5411", "5812", "4511", "7299"] as const
/** The most one `card_purchase` may ask on the test network, in cents. */
export const AGENT_PURCHASE_MAX_CENTS = 500
/** How long `card_purchase` waits for the gateway's answer before answering with the card still deciding. */
export const AGENT_PURCHASE_WAIT_MS = 12_000
