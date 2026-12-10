/**
 * The app's calls to its own API. POSTs carry JSON; the server checks the origin and the session cookie. Every
 * answer is typed by `@uchi/api`.
 */
import type {
  AccountRefusalView,
  AddEmailResult,
  AgentGrantAnswer,
  AgentGrantView,
  AllowancePreparedAnswer,
  AllowanceSubmitAnswer,
  AllowanceTermsRequest,
  CardAnswer,
  CardDetailsAnswer,
  CardLimitRequest,
  CardPreparedAnswer,
  CardShareView,
  CardsAnswer,
  CardTermsRequest,
  EmailOwnerKind,
  EmailView,
  HolderView,
  LinkView,
  Me,
  NameCheckAnswer,
  Prepared,
  Preview,
  PrivatePayment,
  PublicPayment,
  PurchaseView,
  SavedBillView,
  SendPreparedAnswer,
  SendView,
  StickerView,
  WalletPrepared,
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
export type PaymentRow = PublicPayment & { verifiedName: string | null; by?: string | null }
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
  refusals: () => call<{ refusals: AccountRefusalView[] }>("/api/refusals"),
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
  savedBill: (id: string) =>
    call<{ bill: SavedBillView }>(`/api/saved-bills/${encodeURIComponent(id)}`),
  checkBill: (id: string) =>
    call<{ name: string | null; changed: boolean; condition: string | null }>(
      `/api/saved-bills/${encodeURIComponent(id)}/check`,
      {},
    ),
  confirmBill: (id: string) =>
    call<{ confirmed: boolean }>(`/api/saved-bills/${encodeURIComponent(id)}/confirm`, {}),
  renameBill: (id: string, label: string) =>
    call<{ label: string }>(`/api/saved-bills/${encodeURIComponent(id)}/rename`, { label }),
  stickerPhone: () => call<{ phone: string | null }>("/api/stickers"),
  makeSticker: (b: {
    savedBillId: string
    label: string
    madeBy: string
    presetKobo: string | null
    phone: string | null
  }) => call<{ kind: "made"; sticker: StickerView } | Condition>("/api/stickers", b),
  markSticker: (id: string, what: "written" | "locked" | "revoked") =>
    call<{ sticker: StickerView }>(`/api/stickers/${encodeURIComponent(id)}/mark`, { what }),
  tapLink: (id: string, b: { kobo?: string; plan?: string }) =>
    call<{ kind: "link"; link: LinkView } | Condition>(`/api/t/${encodeURIComponent(id)}/link`, b),
  reportSticker: (id: string) =>
    call<{ reported: boolean }>(`/api/t/${encodeURIComponent(id)}/report`, {}),
  email: (owner: EmailOwnerKind, id?: string) =>
    call<{ email: EmailView }>(
      `/api/email?owner=${owner}${id ? `&id=${encodeURIComponent(id)}` : ""}`,
    ),
  addEmail: (owner: EmailOwnerKind, id: string | undefined, address: string) =>
    call<AddEmailResult>("/api/email", { owner, id, address }),
  removeEmail: (owner: EmailOwnerKind, id?: string) =>
    call<{ removed: boolean }>("/api/email/remove", { owner, id }),
  confirmEmail: (t: string) => call<{ address: string }>("/api/email/confirm", { t }),
  stopEmail: (a: string, s: string) => call<{ address: string }>("/api/email/stop", { a, s }),
  deleteBill: (id: string) =>
    call<{ deleted: boolean }>(`/api/saved-bills/${encodeURIComponent(id)}/delete`, {}),
  registerOptions: () =>
    call<{ challengeId: string; options: unknown }>("/api/auth/register/options", {}),
  registerVerify: (challengeId: string, response: unknown) =>
    call<Me>("/api/auth/register/verify", { challengeId, response }),
  signInOptions: () =>
    call<{ challengeId: string; options: unknown }>("/api/auth/sign-in/options", {}),
  signInVerify: (challengeId: string, response: unknown) =>
    call<Me>("/api/auth/sign-in/verify", { challengeId, response }),
  signOut: () => call<Me>("/api/auth/sign-out", {}),

  // pay links (acceptance/S04.md)
  links: () => call<{ links: LinkView[] }>("/api/links"),
  link: (id: string) => call<{ link: LinkView }>(`/api/links/${encodeURIComponent(id)}`),
  makeLink: (b: { ask: BillAskBody; askedBy: string; note?: string; savedBillId?: string }) =>
    call<{ kind: "made"; link: LinkView } | Condition>("/api/links", b),
  editLink: (id: string, b: { ask: BillAskBody; askedBy: string; note?: string }) =>
    call<{ kind: "made"; link: LinkView } | Condition>(
      `/api/links/${encodeURIComponent(id)}/edit`,
      b,
    ),
  cancelLink: (id: string) =>
    call<{ kind: "cancelled"; link: LinkView } | Condition>(
      `/api/links/${encodeURIComponent(id)}/cancel`,
      {},
    ),
  askAgain: (id: string) =>
    call<{ kind: "made"; link: LinkView } | Condition>(
      `/api/links/${encodeURIComponent(id)}/again`,
      {},
    ),
  linkPreview: (id: string) =>
    call<{ kind: "preview"; preview: Preview } | Condition>(
      `/api/links/${encodeURIComponent(id)}/preview`,
      {},
    ),
  linkPay: (id: string, previewId: string) =>
    call<Prepared>(`/api/links/${encodeURIComponent(id)}/pay`, { previewId }),
  walletPrepare: (id: string, previewId: string, address: string) =>
    call<WalletPrepared>(`/api/links/${encodeURIComponent(id)}/wallet`, { previewId, address }),
  walletSubmit: (id: string, paymentId: string, signature: string) =>
    call<{ kind: "sent"; paymentId: string } | Condition | { kind: "refused" }>(
      `/api/links/${encodeURIComponent(id)}/wallet/submit`,
      { paymentId, signature },
    ),
  cards: () => call<CardsAnswer>("/api/cards"),
  card: (id: string) => call<CardAnswer>(`/api/cards/${encodeURIComponent(id)}`),
  purchase: (id: string) => call<PurchaseView>(`/api/cards/purchases/${encodeURIComponent(id)}`),
  purchaseByIssuer: (token: string) =>
    call<PurchaseView>(`/api/cards/purchases/${encodeURIComponent(token)}?issuer=1`),
  cardPrepare: (terms: CardTermsRequest) => call<CardPreparedAnswer>("/api/cards/prepare", terms),
  cardSubmit: (cardId: string, assertion: unknown) =>
    call<{ kind: "sent"; cardId: string } | { kind: "refused"; reason: string } | Condition>(
      "/api/cards/submit",
      { cardId, assertion },
    ),
  cardCancel: (cardId: string) => call<{ cancelled: boolean }>("/api/cards/cancel", { cardId }),
  cardStop: (cardId: string) => call<CardPreparedAnswer>("/api/cards/stop", { cardId }),
  cardLimit: (req: CardLimitRequest) => call<CardPreparedAnswer>("/api/cards/limit", req),
  cardOwed: (cardId: string) =>
    call<CardPreparedAnswer | { kind: "none" }>("/api/cards/owed", { cardId }),
  sendPrepare: (to: string, amount: string) =>
    call<SendPreparedAnswer>("/api/send/prepare", { to, amount }),
  sendSubmit: (hash: string, assertion: unknown) =>
    call<{ kind: "sent"; send: SendView } | { kind: "refused"; reason: string } | Condition>(
      "/api/send/submit",
      { hash, assertion },
    ),
  sendCancel: (hash: string) => call<{ cancelled: boolean }>("/api/send/cancel", { hash }),
  sendStatus: (hash: string) => call<SendView>("/api/send/status", { hash }),
  sends: () => call<{ sends: SendView[] }>("/api/sends"),
  cardFreeze: (cardId: string, frozen: boolean) =>
    call<{ kind: string; state?: string }>("/api/cards/freeze", { cardId, frozen }),
  cardDetailsChallenge: () => call<{ challengeId: string; options: unknown }>("/api/cards/details"),
  cardDetails: (cardId: string, challengeId: string, response: unknown) =>
    call<CardDetailsAnswer>("/api/cards/details", { cardId, challengeId, response }),
  cardTry: (cardId: string, kind: TryKind, cents?: number) =>
    call<{ kind: "sent"; issuerToken: string } | { kind: string }>("/api/cards/try", {
      cardId,
      kind,
      ...(cents ? { cents } : {}),
    }),
  shop: (purchaseId: string, action: ShopAction) =>
    call<{ kind: string }>("/api/cards/shop", { purchaseId, action }),
  cardShare: (cardId: string, name: string, sharerName: string) =>
    call<{ kind: "shared"; share: CardShareView; code: string } | Condition>("/api/cards/share", {
      cardId,
      name,
      sharerName,
    }),
  cardShareStop: (cardId: string) => call<{ kind: "stopped" }>("/api/cards/share/stop", { cardId }),
  claimShare: (code: string) =>
    call<{ kind: "held"; shareId: string } | Condition>("/api/c/claim", { code }),
  holder: (share: string) => call<HolderView>(`/api/c/${encodeURIComponent(share)}`),
  holderTry: (share: string, kind: TryKind, cents?: number) =>
    call<{ kind: "sent"; issuerToken: string } | { kind: string }>(
      `/api/c/${encodeURIComponent(share)}/try`,
      { kind, ...(cents ? { cents } : {}) },
    ),
  holderPurchaseByIssuer: (share: string, token: string) =>
    call<PurchaseView>(
      `/api/c/${encodeURIComponent(share)}/purchases/${encodeURIComponent(token)}?issuer=1`,
    ),
  holderShop: (share: string, purchaseId: string, action: ShopAction) =>
    call<{ kind: string }>(`/api/c/${encodeURIComponent(share)}/shop`, { purchaseId, action }),
  holderDetails: (share: string) =>
    call<CardDetailsAnswer>(`/api/c/${encodeURIComponent(share)}/details`, {}),
  purchaseReclaim: (id: string) =>
    call<{ kind: "started" } | Condition>(
      `/api/cards/purchases/${encodeURIComponent(id)}/reclaim`,
      {},
    ),
  // AI apps (S05): /connect, the allowance page
  allowances: () => call<{ grants: AgentGrantView[] }>("/api/allowances"),
  allowance: (grantId: string) =>
    call<AgentGrantAnswer>(`/api/allowances/${encodeURIComponent(grantId)}`),
  allowancePrepare: (
    b: AllowanceTermsRequest & { requestId?: string | undefined; grantId?: string | undefined },
  ) => call<AllowancePreparedAnswer>("/api/allowances/prepare", b),
  allowanceStop: (grantId: string, disconnect = false) =>
    call<AllowancePreparedAnswer | { kind: "disconnected" } | { kind: "nothing-live" }>(
      "/api/allowances/stop",
      { grantId, disconnect },
    ),
  allowanceSubmit: (b: {
    allowanceId: string
    assertion: unknown
    requestId?: string | undefined
    disconnect?: boolean | undefined
  }) => call<AllowanceSubmitAnswer | Condition>("/api/allowances/submit", b),
  allowanceFinish: (allowanceId: string, requestId?: string) =>
    call<AllowanceSubmitAnswer | Condition>("/api/allowances/finish", { allowanceId, requestId }),
  allowanceCancel: (allowanceId: string) =>
    call<{ dropped: boolean }>("/api/allowances/cancel", { allowanceId }),
  connectReadOnly: (requestId: string) =>
    call<{ redirect: string } | Condition>("/api/connect/read-only", { requestId }),
  connectKeep: (requestId: string) =>
    call<{ redirect: string } | Condition>("/api/connect/keep", { requestId }),
  connectDeny: (requestId: string) =>
    call<{ redirect: string | null }>("/api/connect/deny", { requestId }),
}

export type TryKind = "groceries" | "streaming" | "dinner" | "travel" | "casino"
export type ShopAction = "charge" | "charge-less" | "charge-more" | "cancel" | "refund" | "expire"

export const keys = {
  me: ["me"] as const,
  payments: ["payments"] as const,
  refusals: ["refusals"] as const,
  sends: ["sends"] as const,
  payment: (id: string) => ["payment", id] as const,
  savedBills: ["saved-bills"] as const,
  links: ["links"] as const,
  savedBill: (id: string) => ["saved-bill", id] as const,
  email: (owner: string, id?: string) => ["email", owner, id ?? ""] as const,
  catalogue: (kind: string) => ["catalogue", kind] as const,
  rate: ["rate"] as const,
  cards: ["cards"] as const,
  card: (id: string) => ["card", id] as const,
  holder: (share: string) => ["holder", share] as const,
  purchase: (id: string) => ["purchase", id] as const,
  allowances: ["allowances"] as const,
  allowance: (grantId: string) => ["allowance", grantId] as const,
}
