/**
 * Paybeta, the second provider for Nigerian bills (10 Dec 2026): which bills it sells (`NG_BILLS_VIA`), the one client
 * of a server process, and the body an attempt sends. An attempt sent through Paybeta says so in its own body
 * (`via: "paybeta"`), so the worker always asks the provider it actually bought from.
 */
import {
  abroadOf,
  NIGERIA_BILLERS,
  ngBillVia,
  PAYBETA_AIRTIME,
  PAYBETA_MIN_KOBO,
} from "@uchi/config"
import { koboFromProvider } from "@uchi/core"
import { type Db, nameCheck } from "@uchi/db"
import {
  type Answer,
  type BillRequest,
  nairaNumber,
  PAYBETA_PURCHASE,
  PaybetaClient,
  type PaybetaPurchasePath,
  paybetaEnvFrom,
} from "@uchi/providers"
import { eq } from "drizzle-orm"

let client: PaybetaClient | null = null
export function paybeta(): PaybetaClient {
  if (!client) client = new PaybetaClient(paybetaEnvFrom(process.env))
  return client
}

export type Via = "vtpass" | "paybeta" | "africastalking"

/** Who sells this bill now. */
export function viaFor(r: BillRequest): Via {
  if (r.kind === "at-airtime") return "africastalking"
  if (r.kind === "electricity") return ngBillVia("electricity")
  if (r.kind === "airtime" && PAYBETA_AIRTIME[r.serviceId]) return ngBillVia("airtime")
  return "vtpass"
}

/** Who sells a biller now, by its id (for /status: which billers a failing provider takes down). */
export function viaForBiller(serviceId: string): Via {
  if (abroadOf(serviceId)?.provider === "africastalking") return "africastalking"
  if ((NIGERIA_BILLERS.electricity as readonly string[]).includes(serviceId))
    return ngBillVia("electricity")
  if (PAYBETA_AIRTIME[serviceId]) return ngBillVia("airtime")
  return "vtpass"
}

/** Our wallet at Paybeta, in kobo (`data.availableBalance`), or null without an answer. */
export function paybetaFloatKobo(answer: Answer | null): bigint | null {
  const raw = (answer?.body as { data?: { availableBalance?: unknown } } | null)?.data
    ?.availableBalance
  if (typeof raw !== "string" && typeof raw !== "number") return null
  try {
    return koboFromProvider(typeof raw === "number" ? raw : raw.replace(/,/g, ""))
  } catch {
    return null
  }
}

/**
 * A biller's smallest amount as people see it (the Pay screen's list, the MCP service list): its own, raised to
 * Paybeta's floor when Paybeta sells it, so no list promises an amount the quote then refuses.
 */
export function shownMinKobo(serviceId: string, own: bigint | null): bigint | null {
  if (viaForBiller(serviceId) !== "paybeta") return own
  const floor = (NIGERIA_BILLERS.electricity as readonly string[]).includes(serviceId)
    ? PAYBETA_MIN_KOBO.electricity
    : PAYBETA_MIN_KOBO.airtime
  return own === null || floor > own ? floor : own
}

/** Paybeta's smallest purchase for this bill, in kobo, when it sells it. */
export function paybetaMinKobo(r: BillRequest): bigint | null {
  if (viaFor(r) !== "paybeta") return null
  return r.kind === "electricity" ? PAYBETA_MIN_KOBO.electricity : PAYBETA_MIN_KOBO.airtime
}

/** An attempt's saved body when it goes through Paybeta. */
export type PaybetaAttemptBody = {
  via: "paybeta"
  path: PaybetaPurchasePath
  body: Record<string, unknown>
}

export const isPaybetaBody = (b: unknown): b is PaybetaAttemptBody =>
  !!b && typeof b === "object" && (b as { via?: unknown }).via === "paybeta"

/**
 * What Paybeta is sent for this bill, under our request id as its `reference`. Electricity needs the holder's name
 * and address: the ones the payer saw (the quote's own name check), so what is bought is what was shown.
 */
export async function paybetaAttemptBody(
  db: Db,
  requestId: string,
  r: BillRequest,
  quoted: { name: string | null; nameCheckId: string | null },
): Promise<PaybetaAttemptBody | null> {
  if (r.kind === "airtime") {
    const service = PAYBETA_AIRTIME[r.serviceId]
    if (!service) return null
    return {
      via: "paybeta",
      path: PAYBETA_PURCHASE.airtime,
      body: { service, phoneNumber: r.phone, amount: nairaNumber(r.kobo), reference: requestId },
    }
  }
  if (r.kind === "electricity") {
    let address = ""
    if (quoted.nameCheckId) {
      const [row] = await db
        .select({ result: nameCheck.result })
        .from(nameCheck)
        .where(eq(nameCheck.id, quoted.nameCheckId))
      address = String((row?.result as { address?: unknown } | null)?.address ?? "")
    }
    return {
      via: "paybeta",
      path: PAYBETA_PURCHASE.electricity,
      body: {
        service: r.serviceId,
        meterNumber: r.meter,
        meterType: r.meterType,
        amount: nairaNumber(r.kobo),
        customerName: quoted.name ?? "",
        customerAddress: address,
        reference: requestId,
      },
    }
  }
  return null
}
