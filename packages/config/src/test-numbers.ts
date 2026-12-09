/**
 * VTpass sandbox numbers and what each does (VTpass docs, checked live 9 Dec 2026). Shown as test chips
 * in every number field; the pending and failing numbers fail the name check, so they skip it.
 */
export const TEST_NUMBERS = {
  phoneSucceeds: "08011111111",
  meterPrepaid: "1111111111111",
  meterPostpaid: "1010101010101",
  smartcard: "1212121212",
  jambProfile: "0123456789",
  pending: "201000000000",
  unexpected: "500000000000",
  noResponse: "400000000000",
  timeout: "300000000000",
  /** Answered `016` (the biller said no) by `pay` in the sandbox on 9 Dec 2026: the failing chips. */
  phoneFails: "08033333333",
  meterFails: "1234567890123",
} as const

/** Numbers the name check refuses on purpose: on test deployments these skip it. */
export const TEST_NUMBERS_WITHOUT_NAME_CHECK: readonly string[] = [
  TEST_NUMBERS.pending,
  TEST_NUMBERS.unexpected,
  TEST_NUMBERS.noResponse,
  TEST_NUMBERS.timeout,
  TEST_NUMBERS.meterFails,
]

/**
 * Test numbers that never deliver: their quotes get the short delivery window (`TEST_DELIVERY_WINDOW_MS`), so the
 * refund at the deadline can be watched.
 */
export const TEST_NUMBERS_NEVER_DELIVER: readonly string[] = [
  TEST_NUMBERS.pending,
  TEST_NUMBERS.unexpected,
  TEST_NUMBERS.noResponse,
  TEST_NUMBERS.timeout,
]

/** Every sandbox number: a payment to one of these gets `TEST_CONTACT_PHONE` prefilled. */
export const ALL_TEST_NUMBERS: readonly string[] = Object.values(TEST_NUMBERS)

/**
 * The phone VTpass texts tokens and PINs to on the test numbers (its own success line). A real payment asks the
 * payer for their phone; nothing is filled in for them.
 */
export const TEST_CONTACT_PHONE = TEST_NUMBERS.phoneSucceeds

/**
 * DisCos "Try a test meter" may rotate over: their test meter returns a name, and their minimum fits one starter
 * grant (minimums read live from the catalogue; Eko ₦12,041, Abuja ₦900, Kaduna ₦1,100, Ibadan ₦2,000, Jos with no
 * name and Yola's fixed amounts are left out).
 */
export const TEST_METER_DISCOS = [
  "ikeja-electric",
  "portharcourt-electric",
  "kano-electric",
  "enugu-electric",
  "benin-electric",
  "aba-electric",
] as const
