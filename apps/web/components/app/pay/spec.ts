/**
 * What each kind of bill asks for, in the order people answer it (acceptance/S02.md D-S02-23), and the test
 * numbers its field offers (D-S02-28: each line says what the number did on the test system on 9 Dec).
 */
import { abroadOf, BILLERS, type BillKind, ngBillVia, TEST_NUMBERS } from "@uchi/config"
import type { NumberKind } from "@uchi/core"
import type { MessageKey } from "@uchi/i18n"

export type { NumberKind }
export type AmountKind = "naira" | "plan" | "tv-plan" | "count" | "jamb-plan" | "local"

export type Spec = {
  /** Airtime and data: the number comes first and the network is suggested from it. */
  numberFirst: boolean
  numberKind: NumberKind
  digits: readonly [number, number]
  /** The biller's own record of the holder ("Is this them?"). */
  nameCheck: boolean
  /** Electricity: prepaid or postpaid. */
  meterType: boolean
  amount: AmountKind
  /** A phone VTpass texts the token or PINs to (the number itself when it is a phone); none through Paybeta. */
  contactPhone: "field" | "number" | "none"
  /** Airtime abroad: the country's calling code, shown before the number and stored with it. */
  prefix?: string
  tests: readonly { number: string; line: MessageKey; meterType?: "prepaid" | "postpaid" }[]
}

const never = [
  { number: TEST_NUMBERS.pending, line: "pay.test.pending" },
  { number: TEST_NUMBERS.timeout, line: "pay.test.timeout" },
] as const
/** Paybeta's sandbox answers its timeout number "pending" after about 30 s, and it stays pending (10 Dec). */
const neverVia = (kind: "electricity" | "airtime") =>
  ngBillVia(kind) === "paybeta"
    ? ([never[0], { number: TEST_NUMBERS.timeout, line: "pay.test.timeoutPending" }] as const)
    : never

export function specFor(kind: BillKind, biller: string | null): Spec {
  switch (kind) {
    case "airtime-abroad": {
      // the number is the calling code and the local number; the test system delivers any number in these countries,
      // and VTpass's pending number never delivers (its money comes back at the deadline)
      const a = biller ? abroadOf(biller) : null
      const len = a ? a.prefix.length + a.localDigits : 12
      return {
        numberFirst: false,
        numberKind: "phone",
        digits: [len, len],
        nameCheck: false,
        meterType: false,
        amount: "local",
        contactPhone: "none",
        ...(a ? { prefix: a.prefix } : {}),
        tests: a
          ? [
              { number: a.sample, line: "pay.test.abroad" },
              ...(a.provider === "vtpass"
                ? [{ number: TEST_NUMBERS.pending, line: "pay.test.pending" as const }]
                : []),
            ]
          : [],
      }
    }
    case "electricity":
      return {
        numberFirst: false,
        numberKind: "meter",
        digits: [10, 13],
        nameCheck: true,
        meterType: true,
        amount: "naira",
        // VTpass texts the token; Paybeta, which sells electricity from 10 Dec, sends no text (it's on the receipt)
        contactPhone: ngBillVia("electricity") === "vtpass" ? "field" : "none",
        tests: [
          { number: TEST_NUMBERS.meterPrepaid, line: "pay.test.meter", meterType: "prepaid" },
          { number: TEST_NUMBERS.meterPostpaid, line: "pay.test.postpaid", meterType: "postpaid" },
          { number: TEST_NUMBERS.meterFails, line: "pay.test.fails", meterType: "prepaid" },
          ...neverVia("electricity").map((n) => ({ ...n, meterType: "prepaid" as const })),
        ],
      }
    case "airtime":
      return {
        numberFirst: true,
        numberKind: "phone",
        digits: [11, 12],
        nameCheck: false,
        meterType: false,
        amount: "naira",
        contactPhone: "none",
        tests: [
          { number: TEST_NUMBERS.phoneSucceeds, line: "pay.test.phone" },
          { number: TEST_NUMBERS.phoneFails, line: "pay.test.fails" },
          ...neverVia("airtime"),
        ],
      }
    case "data":
      return {
        numberFirst: true,
        numberKind: "phone",
        digits: [11, 12],
        nameCheck: false,
        meterType: false,
        amount: "plan",
        contactPhone: "none",
        tests: [{ number: TEST_NUMBERS.phoneSucceeds, line: "pay.test.phone" }, ...never],
      }
    case "tv":
      if (biller === "showmax")
        return {
          numberFirst: false,
          numberKind: "phone",
          digits: [11, 12],
          nameCheck: false,
          meterType: false,
          amount: "plan",
          contactPhone: "none",
          tests: [{ number: TEST_NUMBERS.phoneSucceeds, line: "pay.test.voucher" }, ...never],
        }
      return {
        numberFirst: false,
        numberKind: "smartcard",
        digits: [10, 12],
        nameCheck: true,
        meterType: false,
        amount: "tv-plan",
        contactPhone: "field",
        tests: [{ number: TEST_NUMBERS.smartcard, line: "pay.test.smartcard" }, ...never],
      }
    case "exam":
      if (biller === "jamb")
        return {
          numberFirst: false,
          numberKind: "jamb",
          digits: [10, 10],
          nameCheck: true,
          meterType: false,
          amount: "jamb-plan",
          contactPhone: "field",
          tests: [{ number: TEST_NUMBERS.jambProfile, line: "pay.test.jamb" }],
        }
      return {
        numberFirst: false,
        numberKind: "phone",
        digits: [11, 12],
        nameCheck: false,
        meterType: false,
        amount: "count",
        contactPhone: "number",
        tests: [{ number: TEST_NUMBERS.phoneSucceeds, line: "pay.test.pins" }],
      }
  }
}

export const billersOf = (kind: BillKind) => BILLERS[kind] as readonly string[]

/** Number of steps shown in the header ("Step 2 of 4"). */
export function stepsFor(spec: Spec): string[] {
  const steps = ["biller", "number"]
  if (spec.nameCheck) steps.push("name")
  steps.push("amount", "review")
  return steps
}

/**
 * The words a refusal about this number needs, filled here because the server answers some refusals with no values
 * ("{biller} has no {numberKind} •••• {last4}"). The server's own values win where it sends them.
 */
export function numberValues(
  kind: BillKind,
  biller: string,
  number: string,
  billerName: (id: string) => string,
  word: (k: NumberKind) => string,
): Record<string, string> {
  return {
    biller: billerName(biller),
    numberKind: word(specFor(kind, biller).numberKind).toLowerCase(),
    last4: number.slice(-4),
  }
}

/**
 * A plan's name without the price the biller writes into it ("Telegram N25 20MB Oneoff", "Nova - 90 Naira - 1 Day"):
 * the price shows beside it in naira and dollars, so it would read twice.
 */
export function planName(name: string): string {
  const clean = name
    .replace(/\bN\s?\d[\d,]*(\.\d+)?\b/g, " ")
    .replace(/(^|\s[-–]\s)\d[\d,]*(\.\d+)?\s*Naira\b/gi, "$1")
    .replace(/(\s*[-–]\s*){2,}/g, " - ")
    .replace(/^\s*[-–]\s*|\s*[-–]\s*$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim()
  return clean || name
}
