/**
 * The app's calls to its own API. POSTs carry JSON; the server checks the origin and the session cookie. Every
 * answer is typed by `@uchi/api`.
 */
import type {
  Me,
  NameCheckAnswer,
  Prepared,
  Preview,
  PrivatePayment,
  PublicPayment,
} from "@uchi/api"
import type { BillKind } from "@uchi/config"

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(String(body.error ?? status))
  }
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
    cache: "no-store",
  })
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) throw new ApiError(res.status, json)
  return json as T
}

export type Condition = { kind: "condition"; id: string; values: Record<string, string> }
export type CatalogueService = {
  serviceId: string
  name: string
  minKobo: string | null
  maxKobo: string | null
  up: boolean
  on: boolean
}
export type CataloguePlan = {
  serviceId: string
  code: string
  name: string
  kobo: string
  fixed: boolean
}
export type Rate = { text: string; scaled: string; decimals: number; source: string; at: string }
export type SavedBill = {
  id: string
  label: string
  kind: string
  serviceId: string
  number: string
  variant: string | null
  verifiedName: string | null
}
export type PaymentRow = PublicPayment & { verifiedName: string | null }
export type BillAskBody = {
  kind: BillKind
  serviceId: string
  number: string
  variant?: string
  plan?: string
  kobo?: string
  quantity?: number
  phone?: string
}

export const api = {
  me: () => call<Me>("/api/me"),
  rate: () => call<Rate>("/api/rate"),
  catalogue: (kind: string) =>
    call<{ services: CatalogueService[]; plans: CataloguePlan[] }>(
      `/api/catalogue?kind=${encodeURIComponent(kind)}`,
    ),
  nameCheck: (b: { serviceId: string; number: string; variant?: string }) =>
    call<NameCheckAnswer>("/api/name-check", b),
  quote: (ask: BillAskBody) =>
    call<{ kind: "preview"; preview: Preview } | Condition>("/api/quote", { ask }),
  prepare: (previewId: string) => call<Prepared>("/api/pay/prepare", { previewId }),
  submit: (paymentId: string, assertion: unknown) =>
    call<{ kind: "sent" } | Condition | { kind: string }>("/api/pay/submit", {
      paymentId,
      assertion,
    }),
  cancel: (paymentId: string) => call<{ cancelled: boolean }>("/api/pay/cancel", { paymentId }),
  reclaim: (paymentId: string) => call<Prepared>("/api/pay/reclaim", { paymentId }),
  payments: () => call<{ payments: PaymentRow[] }>("/api/payments"),
  payment: (id: string) => call<PrivatePayment>(`/api/payments/${encodeURIComponent(id)}`),
  receipt: (slug: string) => call<PublicPayment>(`/api/receipts/${encodeURIComponent(slug)}`),
  receiptReclaim: (slug: string) =>
    call<{ kind: "started" } | Condition>(`/api/receipts/${encodeURIComponent(slug)}/reclaim`, {}),
  testMeter: () =>
    call<{ serviceId: string; number: string; meterType: string; kobo: string }>(
      "/api/test-meter",
      {},
    ),
  savedBills: () => call<{ bills: SavedBill[] }>("/api/saved-bills"),
  saveBill: (b: Omit<SavedBill, "id">) => call<{ bill: SavedBill }>("/api/saved-bills", b),
  registerOptions: () =>
    call<{ challengeId: string; options: unknown }>("/api/auth/register/options", {}),
  registerVerify: (challengeId: string, response: unknown) =>
    call<Me>("/api/auth/register/verify", { challengeId, response }),
  signInOptions: () =>
    call<{ challengeId: string; options: unknown }>("/api/auth/sign-in/options", {}),
  signInVerify: (challengeId: string, response: unknown) =>
    call<Me>("/api/auth/sign-in/verify", { challengeId, response }),
  signOut: () => call<Me>("/api/auth/sign-out", {}),
}

export const keys = {
  me: ["me"] as const,
  payments: ["payments"] as const,
  payment: (id: string) => ["payment", id] as const,
  savedBills: ["saved-bills"] as const,
  catalogue: (kind: string) => ["catalogue", kind] as const,
  rate: ["rate"] as const,
}
