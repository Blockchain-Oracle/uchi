/**
 * The contracts between the app, the worker, the MCP server and the phone app: request bodies (checked with zod on
 * the server) and the shapes that come back. Money crosses the wire as decimal strings of base units or kobo.
 */
import { BILL_KINDS, WAEC_MAX_PINS } from "@uchi/config"
import type { ConditionId, PaymentStatus } from "@uchi/core"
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
      heldUsd: string
      starter: "none" | "pending" | "confirmed" | "empty"
    }

/** A step on the receipt's timeline, with its transaction. */
export type TimelineStep = { at: string | null; tx: string | null }

/** What anyone with the receipt link may see: no token, name, address or full number (D-S02-25). */
export type PublicPayment = {
  id: string
  slug: string
  version: number
  status: PaymentStatus
  settling: boolean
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
  | { type: "ping" }
