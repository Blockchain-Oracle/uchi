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
} as const

/** Numbers the name check refuses on purpose: on test deployments these skip it. */
export const TEST_NUMBERS_WITHOUT_NAME_CHECK: readonly string[] = [
  TEST_NUMBERS.pending,
  TEST_NUMBERS.unexpected,
  TEST_NUMBERS.noResponse,
  TEST_NUMBERS.timeout,
]
