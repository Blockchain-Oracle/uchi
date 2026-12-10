/**
 * The contracts between the app, the worker, the MCP server and the phone app: request bodies (checked with zod on
 * the server) and the shapes that come back. Money crosses the wire as decimal strings of base units or kobo.
 */
import {
  BILL_KINDS,
  INVOICE_DUE_CHIPS,
  INVOICE_LIMITS,
  LINK_LIMITS,
  WAEC_MAX_PINS,
} from "@uchi/config"
import type { ConditionId, LinkState, PaymentStatus } from "@uchi/core"
import { z } from "zod"

const digits = (min: number, max: number) => z.string().regex(new RegExp(`^\\d{${min},${max}}$`))
const money = z.string().regex(/^\d+$/)

/** A bill as the person asks for it. */
export const BillAsk = z.object({
  kind: z.enum(BILL_KINDS),
  serviceId: z.string().min(2).max(40),
  /** Meter, smartcard, phone or JAMB profile. */
  number: digits(10, 13),
  /** Electricity: prepaid or postpaid; JAMB: the PIN type; TV: renew or change. */
  variant: z.string().max(40).optional(),
  /** A plan (data, TV change, Showmax, WAEC, JAMB): VTpass's variation code. */
  plan: z.string().max(60).optional(),
  /** Naira for flexible amounts (electricity, airtime, TV renew), in kobo. */
  kobo: money.optional(),
  quantity: z.number().int().min(1).max(WAEC_MAX_PINS).optional(),
  /** Where VTpass texts tokens and PINs (electricity, exams, Showmax). */
  phone: digits(11, 11).optional(),
})
export type BillAsk = z.infer<typeof BillAsk>

export const NameCheckRequest = z.object({
  serviceId: z.string().min(2).max(40),
  number: digits(10, 13),
  variant: z.string().max(40).optional(),
})

export type NameCheckAnswer =
  | {
      kind: "found"
      name: string
      address: string | null
      owesKobo: string | null
      minimumKobo: string | null
      status: string | null
      dueDate: string | null
      bouquet: string | null
      renewalKobo: string | null
      nameCheckId: string
    }
  | { kind: "test-number"; nameCheckId: null }
  | { kind: "none"; nameCheckId: null }
  | { kind: "condition"; id: ConditionId; values: Record<string, string> }

export const PreviewRequest = z.object({ ask: BillAsk })

/** A price shown on review (no account needed). */
export type Preview = {
  previewId: string
  kobo: string
  usd: string
  rate: { text: string; source: string; at: string }
  serverNow: string
  expiresAt: string
  deliverWindowS: number
  testWindow: boolean
  verifiedName: string | null
}

export const PrepareRequest = z.object({ previewId: z.string().min(4).max(64) })
export type Prepared =
  | {
      kind: "ready"
      paymentId: string
      userOpHash: string
      challenge: string
      credentialIds: string[]
      /** The passkey's domain: the browser must sign for it, not for the page's own host. */
      rpId: string
      expiresAt: string
    }
  | { kind: "price-moved"; preview: Preview }
  | { kind: "condition"; id: ConditionId; values: Record<string, string> }

const b64url = z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/)

/** A WebAuthn assertion as @simplewebauthn/browser returns it. */
export const AssertionJSON = z.object({
  id: b64url,
  rawId: b64url,
  type: z.literal("public-key"),
  response: z.object({
    authenticatorData: b64url,
    clientDataJSON: b64url,
    signature: b64url,
    userHandle: b64url.optional(),
  }),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  authenticatorAttachment: z.string().optional(),
})

export const SubmitRequest = z.object({
  paymentId: z.string().min(4).max(64),
  assertion: AssertionJSON,
})
export const CancelRequest = z.object({ paymentId: z.string().min(4).max(64) })

/** A registration as @simplewebauthn/browser returns it. */
export const RegistrationJSON = z.object({
  id: b64url,
  rawId: b64url,
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: b64url,
    attestationObject: b64url,
    authenticatorData: b64url.optional(),
    transports: z.array(z.string()).optional(),
    publicKeyAlgorithm: z.number().optional(),
    publicKey: b64url.optional(),
  }),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  authenticatorAttachment: z.string().optional(),
})

export const RegisterVerifyRequest = z.object({
  challengeId: z.string().uuid(),
  response: RegistrationJSON,
})
export const SignInVerifyRequest = z.object({
  challengeId: z.string().uuid(),
  response: AssertionJSON,
})

export type Me =
  | { signedIn: false }
  | {
      signedIn: true
      address: string
      /** Null when the chain didn't answer just now; `lastBalance` and `balanceAt` say what was read before. */
      balance: string | null
      balanceAt: string | null
      lastBalance: string | null
      /** Everything held on Aevum: for bills and for card purchases. */
      heldUsd: string
      heldBillsUsd: string
      heldCardUsd: string
      starter: "none" | "pending" | "confirmed" | "empty"
      /** Shown on pay links and to family (Settings → Account). */
      displayName?: string | null
      /** Push was offered once already (after the first delivery or purchase). */
      pushAsked?: boolean
    }

/** A step on the receipt's timeline, with its transaction. */
export type TimelineStep = { at: string | null; tx: string | null }

/** What anyone with the receipt link may see: no token, name, address or full number (D-S02-25). */
export type PublicPayment = {
  id: string
  /** Paid by this account's auto top-up (its page, for the owner). */
  autoTopupId?: string | null
  slug: string
  version: number
  status: PaymentStatus
  settling: boolean
  /** Still "signing", but the passkey has signed and Aevum is including it (not a question for the person any more). */
  signed?: boolean
  kind: string
  serviceId: string
  /** Electricity: prepaid or postpaid; TV: renew or change. Not private (Pay again uses it). */
  variant: string | null
  /** The plan bought, by its catalogue name (data, TV change, Showmax, exams); null for typed amounts. */
  plan: string | null
  numberLast4: string
  nameChecked: boolean
  kobo: string
  usd: string
  rate: { text: string; source: string; at: string }
  createdAt: string
  deliverBy: string | null
  held: TimelineStep
  sent: TimelineStep
  delivered: TimelineStep
  refunded: TimelineStep & { reason: string | null }
  reclaimed: TimelineStep
  proofHash: string | null
  proofSalt: string | null
  orderId: string
  testNetwork: true
}

/** What the payer sees on their own payment page: the public view plus the name, number and secrets. */
export type PrivatePayment = PublicPayment & {
  verifiedName: string | null
  number: string
  providerReference: string | null
  secrets: {
    token?: string
    kcts?: string[]
    resetToken?: string
    configureToken?: string
    units?: string
    cards?: { serial: string; pin: string }[]
    pin?: string
    voucher?: string
  } | null
  unresolved: string[] | null
}

/** One message on the live stream. */
export type StreamEvent =
  | { type: "payment"; payment: PublicPayment | PrivatePayment }
  | { type: "account"; me: Me }
  | { type: "link"; link: LinkView }
  | { type: "invoice"; invoice: InvoicePublicView }
  | { type: "ping" }

// ------------------------------------------------------------------ the card (S03)

/** What the person chooses for a new card: the sentence's parts. Amounts are base units. */
export const CardTermsRequest = z.object({
  name: z.string().trim().min(1).max(24),
  cap: money,
  most: money,
  period: z.enum(["day", "week", "30d"]),
  /** ISO date-time the card ends. */
  endsAt: z.string().datetime(),
  /** Kinds of shop turned on (0–4: subscriptions, groceries, food and drink, travel, everything else). */
  shopKinds: z.array(z.number().int().min(0).max(4)).min(1).max(5),
  onePurchase: z.boolean().default(false),
})
export type CardTermsRequest = z.infer<typeof CardTermsRequest>

export const CardIdRequest = z.object({ cardId: z.string().min(4).max(64) })
/** Change the limit: the new amounts, period and kinds; the card keeps its name and end date. */
export const CardLimitRequest = z.object({
  cardId: z.string().min(4).max(64),
  cap: money,
  most: money,
  period: z.enum(["day", "week", "30d"]),
  shopKinds: z.array(z.number().int().min(0).max(4)).min(1).max(5),
})
export type CardLimitRequest = z.infer<typeof CardLimitRequest>
export const CardSubmitRequest = z.object({
  cardId: z.string().min(4).max(64),
  assertion: AssertionJSON,
})
export const CardFreezeRequest = z.object({
  cardId: z.string().min(4).max(64),
  frozen: z.boolean(),
})
/** Stop this shop on this card, or allow it again (A26): no Face ID, as freezing. */
export const CardShopStopRequest = z.object({
  cardId: z.string().min(4).max(64),
  shop: z.string().trim().min(1).max(80),
  stopped: z.boolean(),
})
export const CardTryRequest = z.object({
  cardId: z.string().min(4).max(64),
  kind: z.enum(["groceries", "streaming", "dinner", "travel", "casino"]),
  /** A custom amount in cents (the "Over your limit" chip sends more than the card allows). */
  cents: z.number().int().min(1).max(100_000).optional(),
})
/** Share this card (D-S04-12): who it's for, and the sharer's name as they know them. */
export const ShareCardRequest = z.object({
  cardId: z.string().min(4).max(64),
  name: z.string().trim().min(1).max(30),
  sharerName: z.string().trim().min(1).max(30),
})
/** `/c/<code>`: Keep this card on this phone. */
export const ClaimShareRequest = z.object({ code: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
/** The holder's Try the card (the card comes from the share this browser holds). */
export const HolderTryRequest = CardTryRequest.omit({ cardId: true })
export const ShopActionRequest = z.object({
  purchaseId: z.string().min(4).max(64),
  action: z.enum(["charge", "charge-less", "charge-more", "cancel", "refund", "expire"]),
})

export type CardPreparedAnswer =
  | {
      kind: "ready"
      cardId: string
      userOpHash: string
      challenge: string
      credentialIds: string[]
      rpId: string
      expiresAt: string
    }
  | { kind: "condition"; id: ConditionId; values: Record<string, string> }

export type CardState =
  | "signing"
  | "making"
  | "ready"
  | "frozen"
  | "stopping"
  | "stopped"
  | "ended"
  | "failed"

export type CardView = {
  id: string
  name: string
  state: CardState
  last4: string | null
  expMonth: string | null
  expYear: string | null
  cap: string
  most: string
  period: "day" | "week" | "30d"
  startsAt: string
  endsAt: string
  shopKinds: number[]
  onePurchase: boolean
  /** This period, read on chain (null until the allowance is mined). */
  spent: string | null
  left: string | null
  periodEndsAt: string | null
  approveTx: string | null
  revokeTx: string | null
  createdAt: string
  stoppedAt: string | null
  /** An AI app's own card: its limit and Stop are that app's allowance (`/autopay/<grant>`). */
  agentGrantId: string | null
  /** Uchi froze this card (the ops console), with the reason the owner reads; only Uchi opens it again. */
  frozenByUchi: string | null
}

/** A limit the card had before: its numbers, and when it was replaced. */
export type CardLimitView = {
  cap: string
  most: string
  period: "day" | "week" | "30d"
  shopKinds: number[]
  startsAt: string
  endedAt: string | null
  approveTx: string | null
}

/** One card with its purchases, what the account owes (on chain) and the card's earlier limits. */
export type CardAnswer = {
  card: CardView
  purchases: PurchaseView[]
  owed: string
  limits: CardLimitView[]
  /** Who it is shared with now, or was last (null if it never was). */
  share: CardShareView | null
  /** Shops that charge this card about monthly, and shops stopped on it (A26). */
  subscriptions: SubscriptionView[]
}
/** A repeat shop on a card (A26, D-S06b-11): two charges about a month apart (minutes apart on the test network). */
export type SubscriptionView = {
  cardId: string
  shop: string
  shopKey: string
  shopKind: number
  charges: number
  lastAt: string | null
  lastUsd: string | null
  /** The last charge plus the gap between the last two. */
  nextAt: string | null
  stoppedAt: string | null
  /** Purchases there declined since it was stopped. */
  declinedSince: number
}
export type CardsAnswer = { cards: CardView[]; purchases: PurchaseView[]; owed: string }

export type PurchaseStatus =
  | "deciding"
  | "held"
  | "paid"
  | "paid_some_held"
  | "refunded"
  | "reclaimed"
  | "owed"
  | "declined"
  | "late_back"

export type PurchaseView = {
  id: string
  /** Who bought it, when the card was shared and held at the time ("Mum"); null for the card's owner. */
  by: string | null
  /** The card issuer's id for it, last six characters (for help), and the hold's id on Aevum. */
  issuerRef: string
  holdId: string
  cardId: string
  cardName: string
  last4: string | null
  /** The card's own state now: a decline's fix on a card that can no longer spend is Get a new card. */
  cardState: CardView["state"]
  status: PurchaseStatus
  shop: string
  mcc: string | null
  shopKind: number
  asked: string
  held: string
  captured: string
  returned: string
  refunded: string
  owed: string
  declineReason: string | null
  declineValues: Record<string, string> | null
  decidedMs: number | null
  holdTx: string | null
  refusalTx: string | null
  expiresAt: string | null
  createdAt: string
  endedAt: string | null
  steps: { kind: string; amount: string; tx: string | null; at: string | null }[]
}
export const CardDetailsRequest = z.object({
  cardId: z.string().min(4).max(64),
  challengeId: z.string().uuid(),
  response: AssertionJSON,
})
export type CardDetailsAnswer =
  | { kind: "session"; session: string; env: "SANDBOX" | "PRODUCTION"; expiresAt: number }
  | { kind: "refused" }

// ------------------------------------------------------------------ pay links (acceptance/S04.md)

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/)
const hex = z.string().regex(/^0x[0-9a-fA-F]*$/)
export const LinkId = z.string().regex(/^[A-Za-z0-9_-]{22}$/)

export const MakeLinkRequest = z.object({
  ask: BillAsk,
  askedBy: z.string().trim().min(1).max(LINK_LIMITS.askedByMax),
  note: z.string().trim().max(LINK_LIMITS.noteMax).optional(),
  savedBillId: z.string().uuid().optional(),
})
export const EditLinkRequest = MakeLinkRequest.omit({ savedBillId: true })

/** A link as anyone with it may see it: the masked name and the last four only (D-S04-5). */
export type LinkView = {
  id: string
  state: LinkState
  askedBy: string
  note: string | null
  createdAt: string
  expiresAt: string
  /** When the current payer's hold ends (being paid). */
  leaseUntil: string | null
  replacedBy: string | null
  bill: {
    kind: string
    serviceId: string
    variant: string | null
    plan: string | null
    numberLast4: string
    /** "ADEBAYO F.": the first name and initials, never the whole name. */
    nameMasked: string | null
    kobo: string
  }
  /** Who is looking: the asker (by account or this browser) or the payer of this attempt. */
  viewer: { owner: boolean; payer: boolean; signedIn: boolean }
  /** The asker's own view: the whole number and name, to edit and share. */
  owner: { number: string; verifiedName: string | null; ask: BillAsk } | null
  /** This attempt's payment: private to the asker and the payer, public otherwise. */
  payment: PublicPayment | PrivatePayment | null
  /** "0x12…ab" for a wallet, null for an account (never an account's address). */
  paidFrom: string | null
  /** Whether this account, or a wallet paid from this browser, delivered to this number before (D-S04-7). */
  paidBefore: boolean
  serverNow: string
}

export type MadeLink = { kind: "made"; link: LinkView }

/** Where a tap sticker stands for whoever opens `/t/<id>` (D-S04-9). */
export type StickerState = "active" | "revoked" | "orphaned" | "name_changed"

/** A tap sticker as its owner sees it on the saved bill's page. */
export type StickerView = {
  id: string
  label: string
  madeBy: string
  presetKobo: string | null
  createdAt: string
  writtenAt: string | null
  lockedAt: string | null
  revokedAt: string | null
  reportedAt: string | null
  reports: number
}

/** `/t/<id>`: what anyone who taps sees, before any signature; never the full number or the full name. */
export type TapView = {
  id: string
  state: StickerState
  madeBy: string
  createdAt: string
  presetKobo: string | null
  bill: {
    kind: string
    serviceId: string
    variant: string | null
    numberLast4: string
    nameMasked: string | null
    /** The live check at open: false when the biller couldn't be asked just now. */
    checked: boolean
  } | null
  /** A TV bill renews its current bouquet: the price the biller gives now. */
  renewKobo: string | null
  paidBefore: boolean
  viewer: { owner: boolean; signedIn: boolean }
  /** The owner's own: the saved bill, to ask family to pay it. */
  savedBillId: string | null
}

/** A saved bill's page (D-S04-8): its payments and tokens, its links, and the name as last checked. */
export type SavedBillView = {
  id: string
  label: string
  kind: string
  serviceId: string
  number: string
  variant: string | null
  /** The name the owner accepted. */
  verifiedName: string | null
  /** When the biller was last asked, and what it answered then (null when it had no name). */
  checkedAt: string | null
  nameNow: string | null
  payments: PrivatePayment[]
  links: LinkView[]
  stickers: StickerView[]
}

export const LinkPayRequest = z.object({ previewId: z.string().min(4).max(64) })
export const WalletPrepareRequest = z.object({
  previewId: z.string().min(4).max(64),
  address,
})
export type WalletPrepared =
  | {
      kind: "ready"
      paymentId: string
      /** EIP-3009 ReceiveWithAuthorization, its domain read from tUSD8 itself. */
      typedData: {
        domain: { name: string; version: string; chainId: number; verifyingContract: string }
        types: Record<string, { name: string; type: string }[]>
        primaryType: "ReceiveWithAuthorization"
        message: {
          from: string
          to: string
          value: string
          validAfter: string
          validBefore: string
          nonce: string
        }
      }
      expiresAt: string
    }
  | { kind: "price-moved"; preview: Preview }
  | { kind: "condition"; id: ConditionId; values: Record<string, string> }
export const WalletSubmitRequest = z.object({
  paymentId: z.string().min(4).max(64),
  signature: hex.max(2 + 2 * 4096),
})

/** Whose address: the signed-in account's, a pay link's asker's, a wallet payment's payer's (D-S04-11). */
export type EmailOwnerKind = "account" | "link" | "payment"
/** An address someone gave, and whether its confirmation link was opened. */
export type EmailView = { address: string; confirmed: boolean } | null
export type AddEmailResult =
  | { kind: "sent"; address: string }
  | { kind: "invalid" }
  | { kind: "too-many" }
  | { kind: "not-yours" }

/** A card's share as its owner sees it: who it's for, and whether the link was opened (D-S04-12). */
export type CardShareView = {
  id: string
  name: string
  sharerName: string
  state: "sent" | "held" | "ended"
  createdAt: string
  claimedAt: string | null
  endedAt: string | null
}
/** `/c/<code>` before anything is signed: whose card, and whether this browser may keep it. */
export type OpenShareView = {
  state: "open" | "mine" | "taken" | "ended"
  shareId: string | null
  name: string
  sharerName: string
  card: {
    name: string
    last4: string | null
    state: CardState
    cap: string
    period: "day" | "week" | "30d"
  }
}
/** The holder's page: the card, what's left, and only the purchases made while they hold it. */
export type HolderView = {
  share: { id: string; name: string; sharerName: string; claimedAt: string }
  card: CardView
  purchases: PurchaseView[]
}

// ------------------------------------------------------------------ Send (dollars out to any address)

/** Send: where the dollars go (any address on Aevum) and how many, in base units. */
export const SendRequest = z.object({
  to: z
    .string()
    .trim()
    .regex(/^0x[0-9a-fA-F]{40}$/),
  amount: money,
  /** Give it back (S06b): a paid invoice of yours; the server takes its payer and amount from it. */
  invoiceId: z
    .string()
    .regex(/^[A-HJ-NP-Z2-9]{6}$/)
    .optional(),
})
export type SendRequest = z.infer<typeof SendRequest>
export const SendHashRequest = z.object({ hash: z.string().regex(/^0x[0-9a-fA-F]{64}$/) })
export const SendSubmitRequest = SendHashRequest.extend({ assertion: AssertionJSON })

/** A send ready for Face ID (its operation's hash is the send's id), or why it can't go. */
export type SendPreparedAnswer =
  | {
      kind: "ready"
      userOpHash: string
      challenge: string
      credentialIds: string[]
      rpId: string
      expiresAt: string
    }
  | { kind: "condition"; id: ConditionId; values: Record<string, string> }

/** A send as its sheet follows it: waiting for Face ID, on its way, done (with its transaction) or failed. */
export type SendView = {
  hash: string
  status: "signing" | "sending" | "sent" | "failed"
  to: string
  amount: string
  tx: string | null
  /** ISO time it was made, so Activity and Recent can place it among payments. */
  createdAt: string
  /** An invoice this paid (Face ID on `/i`) or gave back (S06b): its address, number and the other side's name. */
  invoice?: InvoiceRef
}

/** An invoice named on another row (Activity, Recent): `/i/<id>`, "0007", and the sender's or client's name. */
export type InvoiceRef = { id: string; number: string; name: string; kind: "paid" | "given-back" }

// ------------------------------------------------------------------ AI apps (S05)

const shopKindList = z.array(z.number().int().min(0).max(4)).min(1).max(5)

/** The sentence an AI app pays under (acceptance/S05.md D-S05-3, D-S05-4). Amounts are base units. */
export const AllowanceTermsRequest = z.object({
  /** The saved bills it may pay: at least one (Codex #1). */
  bills: z.array(z.string().uuid()).min(1).max(16),
  cap: money,
  /** The most per bill or purchase; null means the whole limit. */
  most: money.nullable().default(null),
  period: z.enum(["day", "week", "30d"]),
  /** ISO date-time it ends (at most 90 days). */
  endsAt: z.string().datetime(),
  /** A card of its own, with the kinds of shop it may use; null for none. */
  card: z.object({ shopKinds: shopKindList }).nullable().default(null),
})
export type AllowanceTermsRequest = z.infer<typeof AllowanceTermsRequest>

/** Allow from /connect: for a sign-in request (an app waiting for its code) or an existing connection. */
export const AllowancePrepareRequest = AllowanceTermsRequest.extend({
  requestId: z.string().uuid().optional(),
  grantId: z.string().uuid().optional(),
})
export const ConnectRequestId = z.object({ requestId: z.string().uuid() })
export const GrantIdRequest = z.object({ grantId: z.string().uuid() })
export const AllowanceIdRequest = z.object({ allowanceId: z.string().min(4).max(64) })
export const AllowanceSubmitRequest = AllowanceIdRequest.extend({
  assertion: AssertionJSON,
  /** The sign-in this Allow answers, when an app waits for its code. */
  requestId: z.string().uuid().optional(),
  /** A web Stop that also ends the connection (Disconnect). */
  disconnect: z.boolean().optional(),
})
export const AllowanceFinishRequest = AllowanceIdRequest.extend({
  requestId: z.string().uuid().optional(),
})
export const AllowanceStopRequest = GrantIdRequest.extend({
  disconnect: z.boolean().default(false),
})

/** One bill in an allowance, as it was chosen. */
export type AllowedBillView = {
  savedBillId: string
  label: string
  kind: string
  serviceId: string
  numberLast4: string
  verifiedName: string | null
}

export type AllowanceState =
  | "signing"
  | "active"
  | "stopping"
  | "stopped"
  | "replaced"
  | "failed"
  | "ended"

/** One allowance (a grant has one live, and earlier ones as history). Spent and left are read on chain. */
export type AgentAllowanceView = {
  id: string
  state: AllowanceState
  /** Its id on chain. */
  chainId: string
  cap: string
  most: string
  lifetime: string
  period: "day" | "week" | "30d"
  startsAt: string
  endsAt: string
  bills: AllowedBillView[]
  shopKinds: number[]
  cardId: string | null
  spent: string | null
  left: string | null
  periodEndsAt: string | null
  approveTx: string | null
  revokeTx: string | null
  stoppedBy: "chat" | "web" | "disconnect" | "change" | null
  stoppedAt: string | null
  createdAt: string
}

/** A spend the chain refused: the error, its numbers, what was asked, and the failed transaction (null past the day's budget). */
export type AgentRefusalView = {
  id: string
  kind: "bill" | "card"
  /** A condition id, a card decline's reason ("shop-kind-off"), or "refused" for an error with no words. */
  condition: string
  values: Record<string, string>
  asked: Record<string, string>
  txHash: string | null
  createdAt: string
}

/** A refusal in the account's own lists (Home's Needs you, Activity): which AI app, and its allowance page. */
export type AccountRefusalView = AgentRefusalView & { appName: string; grantId: string }

/** A connected AI app. */
export type AgentGrantView = {
  id: string
  appName: string
  label: string
  verified: boolean
  scopes: string[]
  /** The key the worker signs its bills with (an address; never a secret). */
  agentKey: string
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
  allowance: AgentAllowanceView | null
}

/** The allowance page: the app, its live allowance and history, its card, what it paid and bought, and refusals. */
export type AgentGrantAnswer = {
  grant: AgentGrantView
  history: AgentAllowanceView[]
  card: CardView | null
  payments: PrivatePayment[]
  purchases: PurchaseView[]
  refusals: AgentRefusalView[]
}

/** A saved bill /connect can put in the sentence. */
export type ConnectBill = {
  id: string
  label: string
  kind: string
  serviceId: string
  numberLast4: string
  verifiedName: string | null
}

/** What /connect draws: the app asking (or the connection being changed), the account's bills, and the live allowance. */
export type ConnectView = {
  request: {
    id: string
    appName: string
    label: string
    verified: boolean
    expiresAt: string
  } | null
  /** The connection this sign-in would continue (same app, same account) or the one being changed. */
  grant: AgentGrantView | null
  bills: ConnectBill[]
}

export type AllowancePreparedAnswer =
  | {
      kind: "ready"
      allowanceId: string
      userOpHash: string
      challenge: string
      credentialIds: string[]
      rpId: string
      expiresAt: string
    }
  | { kind: "condition"; id: ConditionId; values: Record<string, string> }

/** After Face ID: allowed (with where the app is waiting, if it is), still on its way, or refused. */
export type AllowanceSubmitAnswer =
  | { kind: "allowed"; redirect: string | null; grantId: string }
  | { kind: "sent"; allowanceId: string }
  | { kind: "failed" }
  | { kind: "refused"; reason: "signature" | "not-prepared" | "bundler" }

// ------------------------------------------------------------------ what the MCP tools answer (S05 D-S05-11, D-S05-12)
// Built field by field for the model (Codex #14): masked number, holder's first name and initials, ₦ and $, the
// stage. A token or PIN goes only in a tool result's `_meta`, to the card, for the account's own connection.

/** "Paid by Claude under your allowance · $0.06 of $0.25 used · resets 9 Jan". */
export type McpStrip = {
  appName: string
  state: AllowanceState
  spent: string | null
  cap: string
  left: string | null
  resetAt: string | null
  endsAt: string
  allowanceUrl: string
  /** Stop's transaction on Aevum, once stopped. */
  revokeTx: string | null
}

/** A refusal as the card and the text say it: the graph's condition with its numbers, and the failed transaction. */
export type McpRefusal = {
  condition: string
  values: Record<string, string>
  txHash: string | null
}

export type McpBillStage =
  | "quote"
  | "link"
  | "paying"
  | "held"
  | "delivering"
  | "delivered"
  | "refunding"
  | "refunded"
  | "refused"
  | "expired"
  | "cancelled"
  | "not_funded"

export type McpBill = {
  view: "bill"
  stage: McpBillStage
  quoteId: string | null
  paymentId: string | null
  linkId: string | null
  billKind: string
  serviceId: string
  serviceName: string
  plan: string | null
  numberLast4: string
  holder: string | null
  kobo: string
  usd: string
  expiresAt: string | null
  deliverBy: string | null
  payUrl: string | null
  receiptUrl: string | null
  fundTx: string | null
  releaseTx: string | null
  refundTx: string | null
  reason: string | null
  /** At quote: whether the allowance covers it (the chain decides when paying). */
  coverage: { inAllowance: boolean; covered: boolean; left: string | null; most: string } | null
  refusal: McpRefusal | null
  strip: McpStrip | null
  testNetwork: true
}

export type McpPurchase = {
  view: "purchase"
  purchaseId: string | null
  status: PurchaseStatus | "deciding"
  shop: string
  shopKind: number
  asked: string
  held: string
  captured: string
  returned: string
  holdTx: string | null
  refusalTx: string | null
  decline: { reason: string; values: Record<string, string> } | null
  decidedMs: number | null
  expiresAt: string | null
  last4: string | null
  reason: string | null
  strip: McpStrip | null
}

export type McpAllowance = {
  view: "allowance"
  grantId: string
  appName: string
  agentKey: string
  state: AllowanceState | "none"
  cap: string | null
  most: string | null
  period: "day" | "week" | "30d" | null
  spent: string | null
  left: string | null
  resetAt: string | null
  endsAt: string | null
  bills: {
    label: string
    billKind: string
    serviceId: string
    numberLast4: string
    holder: string | null
  }[]
  card: { last4: string | null; shopKinds: number[]; state: CardState } | null
  payments: {
    paymentId: string
    serviceId: string
    numberLast4: string
    kobo: string
    usd: string
    status: string
    createdAt: string
  }[]
  refusals: (McpRefusal & { kind: "bill" | "card"; createdAt: string })[]
  approveTx: string | null
  revokeTx: string | null
  allowanceUrl: string
  connectUrl: string
}

// ------------------------------------------------------------------ auto top-up (S06, acceptance/S06.md D-S06-1…7)

export const AutoSchedule = z.discriminatedUnion("every", [
  z.object({ every: z.literal("week"), weekday: z.number().int().min(0).max(6) }),
  z.object({ every: z.literal("2weeks"), anchor: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  z.object({ every: z.literal("month"), day: z.number().int().min(1).max(28) }),
  z.object({ every: z.literal("tv-due"), daysBefore: z.number().int().min(1).max(7) }),
])
export type AutoSchedule = z.infer<typeof AutoSchedule>

/** Turn on (or Change): the saved bill, what each run buys, when, the 30-day ceiling, the end, the heads-up. */
export const AutoTermsRequest = z.object({
  savedBillId: z.string().uuid(),
  /** Naira for a typed amount (electricity, airtime, TV renew), in kobo; or a plan's code. */
  kobo: money.optional(),
  plan: z.string().max(60).optional(),
  schedule: AutoSchedule,
  /** The most it may spend each 30 days, tUSD8 base units: the cap on chain. */
  ceiling: money,
  /** ISO date-time it ends; null runs for a year. */
  endsAt: z.string().datetime().nullable(),
  headsUp: z.boolean(),
  /** Change: the auto top-up it replaces. */
  autoTopupId: z.string().min(4).max(64).optional(),
})
export type AutoTermsRequest = z.infer<typeof AutoTermsRequest>

export const AutoIdRequest = z.object({ autoTopupId: z.string().min(4).max(64) })
export const AutoSubmitRequest = AutoIdRequest.extend({ assertion: AssertionJSON })
export const AutoActRequest = AutoIdRequest.extend({
  act: z.enum(["skip", "unskip", "pause", "resume", "run-now", "confirm-name"]),
})

export type AutoState =
  | "signing"
  | "active"
  | "paused"
  | "needs"
  | "stopping"
  | "stopped"
  | "ended"
  | "failed"

export type AutoRunView = {
  id: string
  slotAt: string
  trigger: "schedule" | "retry" | "now"
  state: "queued" | "sending" | "paid" | "needs" | "failed"
  condition: string | null
  values: Record<string, string> | null
  paymentId: string | null
  /** The payment's status once there is one. */
  status: PaymentStatus | null
  kobo: string | null
  usd: string | null
  createdAt: string
}

export type AutoTopupView = {
  id: string
  state: AutoState
  pausedBy: "person" | "name-changed" | null
  pausedAt: string | null
  bill: {
    id: string
    label: string
    kind: string
    serviceId: string
    variant: string | null
    numberLast4: string
    verifiedName: string | null
  }
  planName: string | null
  plan: string | null
  kobo: string
  /** One run's dollars at today's rate (null when the rate can't be read). */
  usdEstimate: string | null
  schedule: AutoSchedule
  headsUp: boolean
  nextRunAt: string | null
  /** The next three runs as the scheduler will run them (a skipped one left out). */
  nextRuns: string[]
  skippedRunAt: string | null
  /** The heads-up went out for the next run. */
  dueSoon: boolean
  needs: { id: string; values: Record<string, string>; at: string } | null
  /** The cap on chain each 30 days, what this period spent, what's left and when the period ends. */
  ceiling: string
  spent: string | null
  left: string | null
  periodEndsAt: string | null
  maxPerSpend: string
  startsAt: string
  endsAt: string
  chainId: string
  keeper: string
  approveTx: string | null
  revokeTx: string | null
  stoppedAt: string | null
  stoppedBy: "person" | "delete" | null
  endedAt: string | null
  createdAt: string
  /** A run is being sent or its payment hasn't finished: the next waits for it. */
  runningPaymentId: string | null
  /** Test network: Run the next one now is allowed (nothing running, spaced 2 minutes). */
  canRunNow: boolean
  /** The TV decoder's due date the biller gave at the last check, when it gives one. */
  dueDate: string | null
  runs: AutoRunView[]
}

export type AutoPreparedAnswer = AllowancePreparedAnswer
export type AutoSubmitAnswer =
  | { kind: "done"; autoTopupId: string }
  | { kind: "sent"; autoTopupId: string }
  | { kind: "failed" }
  | { kind: "refused"; reason: "signature" | "not-prepared" | "bundler" }

// ------------------------------------------------------------------ the account (S06 Settings)

export const NOTICE_TOPICS = [
  "delivered",
  "refunded",
  "family",
  "auto",
  "ai",
  "card",
  "invoices",
  "tv",
  "security",
] as const
export type NoticeTopicId = (typeof NOTICE_TOPICS)[number]

export const DisplayNameRequest = z.object({ name: z.string().trim().max(40) })
export const NotifyPrefsRequest = z.object({
  topic: z.enum(NOTICE_TOPICS).exclude(["security"]),
  on: z.boolean(),
})
export const JoinCodeRequest = z.object({ code: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
export const JoinVerifyRequest = JoinCodeRequest.extend({
  challengeId: z.string().uuid(),
  response: RegistrationJSON,
  deviceName: z.string().trim().max(40),
})
export const JoinIdRequest = z.object({ joinId: z.string().min(4).max(64) })
export const RemoveDeviceRequest = z.object({ credentialId: z.string().min(8).max(1400) })
export const AccountOpRequest = z.object({ hash: z.string().regex(/^0x[0-9a-fA-F]{64}$/) })
export const AccountSubmitRequest = AccountOpRequest.extend({ assertion: AssertionJSON })

export type DeviceView = {
  credentialId: string
  name: string | null
  state: "active" | "pending"
  createdAt: string
  lastUsedAt: string | null
  /** This browser signed in with it. */
  thisOne: boolean
}

export type SettingsView = {
  address: string
  displayName: string | null
  email: EmailView
  prefs: Record<NoticeTopicId, boolean>
  devices: DeviceView[]
  pushOn: boolean
  createdAt: string
}

/** Add a device, as each screen sees it: the QR's link while it waits, then the new device's name and match code. */
export type JoinView = {
  id: string
  state: "waiting" | "joined" | "adding" | "added" | "cancelled" | "failed" | "expired"
  url: string | null
  expiresAt: string
  deviceName: string | null
  /** Four digits from the new passkey's key: both screens show them before Add with Face ID. */
  match: string | null
}

export type AccountPreparedAnswer =
  | {
      kind: "ready"
      userOpHash: string
      challenge: string
      credentialIds: string[]
      rpId: string
      expiresAt: string
    }
  | { kind: "condition"; id: ConditionId; values: Record<string, string> }

export type AccountSubmitAnswer =
  | { kind: "done" }
  | { kind: "sent" }
  | { kind: "failed" }
  | { kind: "refused"; reason: "signature" | "not-prepared" | "bundler" }

/** What deleting the account would do, read back before Face ID. */
export type DeleteReadBack =
  | {
      kind: "ready"
      /** Dollars that stay at the address on Aevum (Send them out first if you want them). */
      balance: string
      address: string
      allowances: number
      autoTopups: number
      aiApps: number
      cards: number
      savedBills: number
      payments: number
      /** Signed invoices nobody has paid: cancelled on Aevum by the same operation. */
      openInvoices: number
    }
  | { kind: "condition"; id: ConditionId; values: Record<string, string> }

// ------------------------------------------------------------------ Activity in full (S06 D-S06-8)

export const ACTIVITY_TABS = ["all", "onway", "card", "links", "refunded", "money"] as const
export type ActivityTab = (typeof ACTIVITY_TABS)[number]
export const ACTIVITY_WHO = ["you", "family", "ai", "auto", "holder"] as const
export type ActivityWho = (typeof ACTIVITY_WHO)[number]

export const ActivityQuery = z.object({
  tab: z.enum(ACTIVITY_TABS).default("all"),
  q: z.string().trim().max(60).optional(),
  who: z.enum(ACTIVITY_WHO).optional(),
  kind: z.enum([...BILL_KINDS, "card", "send", "in"] as [string, ...string[]]).optional(),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  cursor: z.string().max(200).optional(),
})
export type ActivityQueryInput = z.input<typeof ActivityQuery>

export type MoneyInView = {
  id: string
  from: string
  usd: string
  tx: string
  createdAt: string
  /** Dollars an invoice of yours brought in (S06b). */
  invoice?: InvoiceRef
}

/** One row of Activity, whatever it is: its own view, placed by time. */
export type ActivityItem =
  | {
      source: "payment"
      key: string
      at: string
      payment: PublicPayment & {
        verifiedName: string | null
        by: string | null
        auto: boolean
        family: string | null
      }
    }
  | { source: "purchase"; key: string; at: string; purchase: PurchaseView }
  | { source: "send"; key: string; at: string; send: SendView }
  | { source: "in"; key: string; at: string; in: MoneyInView }
  | { source: "refusal"; key: string; at: string; refusal: AccountRefusalView }

export type ActivityPage = {
  items: ActivityItem[]
  counts: Record<ActivityTab, number>
  /** The next page's cursor, bound to these filters; null on the last page. */
  next: string | null
}

// ------------------------------------------------------------------ invoices (S06b)

const invoiceText = (max: number) => z.string().trim().max(max)

/** A draft as the form sends it; checked again in full (core `checkInvoice`) before it can be signed. */
export const InvoiceDraftJSON = z.object({
  from: z.object({
    name: invoiceText(INVOICE_LIMITS.nameMax),
    business: invoiceText(INVOICE_LIMITS.nameMax).optional(),
    address: invoiceText(INVOICE_LIMITS.addressMax).optional(),
  }),
  client: z.object({
    name: invoiceText(INVOICE_LIMITS.nameMax),
    email: invoiceText(254).optional(),
    address: invoiceText(INVOICE_LIMITS.addressMax).optional(),
  }),
  lines: z
    .array(
      z.object({
        description: invoiceText(INVOICE_LIMITS.descriptionMax),
        quantity: z.number().int().min(0).max(INVOICE_LIMITS.maxQuantity),
        unitPrice: money.max(16),
      }),
    )
    .max(INVOICE_LIMITS.maxLines),
  due: z.object({ kind: z.enum(INVOICE_DUE_CHIPS), date: z.string().max(10) }),
  note: invoiceText(INVOICE_LIMITS.noteMax).optional(),
  reminders: z.boolean(),
})
export type InvoiceDraftJSON = z.infer<typeof InvoiceDraftJSON>

export const InvoiceId = z.string().regex(/^[A-HJ-NP-Z2-9]{6}$/)
export const InvoiceSaveRequest = z.object({
  id: InvoiceId.optional(),
  draft: InvoiceDraftJSON,
  replacesId: InvoiceId.optional(),
})
export const InvoiceCopyRequest = z.object({ correct: z.boolean() })
export const InvoiceSignRequest = z.object({ assertion: AssertionJSON })
export const InvoiceOpRequest = SendHashRequest.extend({ assertion: AssertionJSON })
export const InvoiceRemindRequest = z.object({ test: z.boolean().optional() })
export const InvoiceRemindersRequest = z.object({ on: z.boolean() })
export const InvoiceWalletRequest = z.object({ address })
export const InvoiceWalletSubmitRequest = z.object({ signature: hex.max(2 + 2 * 4096) })
export const InvoiceReceiptRequest = z.object({ email: z.string().trim().max(254) })

/** The paper as people read it: from the signed snapshot, or from a draft before signing. Money in base units. */
export type InvoicePaper = {
  number: string | null
  issuer: string
  from: { name: string; business: string; address: string }
  to: { name: string; address: string }
  lines: { description: string; quantity: number; unitPrice: string; amount: string }[]
  total: string
  issued: string | null
  due: string
  note: string
}

export type InvoiceStateId =
  | "draft"
  | "open"
  | "overdue"
  | "paying"
  | "paid"
  | "cancelled"
  | "refunded"

/** `/i/<id>` for anyone with the link. `signature` is the check on Aevum (pending while the account is being made). */
export type InvoicePublicView = {
  id: string
  state: InvoiceStateId
  signature: "valid" | "invalid" | "pending"
  paper: InvoicePaper | null
  amount: string
  sender: { name: string; first: string; address: string }
  dueAt: string | null
  daysOverdue: number
  /** The signed-in viewer sent it. */
  own: boolean
  /** The viewer paid this sender before. */
  paidBefore: boolean
  /** This browser holds the 10-minute hold while it pays. */
  leaseMine: boolean
  paid: { at: string; payer: string; tx: string | null; byAccount: boolean } | null
  cancelled: { at: string | null; replacedBy: { id: string; number: string | null } | null } | null
  refunded: { at: string; tx: string } | null
  /** Pay by plain transfer (S07): the invoice's own address on Aevum and what has arrived there, in tUSD8 units;
   * null once it can't be paid, or while the chain can't be read. */
  transfer: { address: string; received: string } | null
}

export type InvoiceListRow = {
  id: string
  number: string | null
  client: string
  state: InvoiceStateId
  amount: string
  due: string | null
  openedAt: string | null
  paidAt: string | null
  draftedBy: string | null
  createdAt: string
}

export const INVOICE_TABS = ["all", "open", "overdue", "paid", "drafts", "cancelled"] as const
export type InvoicesTab = (typeof INVOICE_TABS)[number]

export type InvoicesView = {
  rows: InvoiceListRow[]
  counts: Record<InvoicesTab, number>
  owed: { total: string; count: number }
  overdue: { total: string; count: number }
  paidThisMonth: { total: string; count: number }
  /** Who the last signed invoice was from: a new one starts with it. */
  lastFrom: { name: string; business: string; address: string } | null
}

export type InvoiceTimelineKind =
  | "signed"
  | "emailed"
  | "opened"
  | "reminder"
  | "paid"
  | "cancelled"
  | "replaced"
  | "refunded"
  | "reminders-off"

/** The sender's own page. */
export type InvoiceSenderView = {
  id: string
  status: "draft" | "open" | "paid" | "cancelled" | "refunded"
  draft: InvoiceDraftJSON
  draftedBy: string | null
  view: InvoicePublicView | null
  draftPaper: InvoicePaper | null
  clientEmail: string | null
  /** The client pressed "Stop emails about this invoice". */
  clientStopped: boolean
  remindersOn: boolean
  timeline: { kind: InvoiceTimelineKind; at: string; values: Record<string, string> }[]
  nextReminder: string | null
  lastReminder: string | null
  remindToday: boolean
  replaces: { id: string; number: string | null } | null
  leaseBlocksCancel: boolean
}

type InvoiceCondition = { kind: "condition"; id: string; values: Record<string, string> }

export type InvoiceSignPrepared =
  | {
      kind: "ready"
      challenge: string
      credentialIds: string[]
      rpId: string
      expiresAt: string
      number: string
    }
  | { kind: "invalid"; errors: { field: string; code: string }[] }
  | InvoiceCondition

export type InvoiceSignResult =
  | { kind: "signed"; id: string }
  | { kind: "refused"; reason: "signature" | "not-prepared" | "chain" }
  | InvoiceCondition

export type InvoiceOpPrepared =
  | {
      kind: "ready"
      userOpHash: string
      challenge: string
      credentialIds: string[]
      rpId: string
      expiresAt: string
    }
  | InvoiceCondition

export type InvoiceOpResult =
  | { kind: "sent"; status: "sending" | "done" | "failed"; tx: string | null }
  | { kind: "refused"; reason: "signature" | "not-prepared" | "bundler" }

export type InvoiceWalletPrepared =
  | {
      kind: "ready"
      typedData: {
        domain: { name: string; version: string; chainId: number; verifyingContract: string }
        types: Record<string, { name: string; type: string }[]>
        primaryType: "ReceiveWithAuthorization"
        message: Record<string, string>
      }
      expiresAt: string
    }
  | InvoiceCondition

// ------------------------------------------------------------------ ops (S07)

/** One console action, by name, with what it acts on (acceptance/S07.md D-S07-7). */
export const OpsAsk = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("switch"),
    key: z.enum(["paying", "card-purchases"]),
    on: z.boolean(),
  }),
  z.object({ action: z.literal("biller"), serviceId: z.string().min(2).max(80), on: z.boolean() }),
  z.object({ action: z.literal("requery"), paymentId: z.string().min(4).max(64) }),
  z.object({ action: z.literal("refund"), paymentId: z.string().min(4).max(64) }),
  z.object({
    action: z.literal("refundDelivered"),
    paymentId: z.string().min(4).max(64),
    usd: z.string().regex(/^[1-9][0-9]{0,15}$/),
  }),
  z.object({ action: z.literal("reread"), purchaseId: z.string().min(4).max(64) }),
  z.object({ action: z.literal("freeze"), cardId: z.string().min(4).max(64), on: z.boolean() }),
])
export type OpsAsk = z.infer<typeof OpsAsk>
/** Prepare: the action and why; the answer is the passkey request for it. */
export const OpsPrepareRequest = z.object({
  ask: OpsAsk,
  reason: z.string().trim().min(3).max(200),
})
/** Act: the prepared action's id and the passkey's answer over it. */
export const OpsActRequest = z.object({ id: z.string().uuid(), response: AssertionJSON })
export type OpsActAnswer =
  | { kind: "done"; result: string; tx?: string | null }
  | { kind: "queued"; result: string }
  | { kind: "refused"; reason: string }
