/**
 * Passkey signatures in the form BillAccount reads: `qx ‖ qy ‖ abi.encode(r, s, challengeIndex, typeIndex,
 * authenticatorData, clientDataJSON)`, with `s` in the lower half (OpenZeppelin's P256 refuses the upper half).
 * The browser's assertion (WebAuthn's DER signature and base64url fields) is turned into that here.
 */
import { Base64, PublicKey, Signature, WebAuthnP256 } from "ox"
import { bytesToHex, concat, encodeAbiParameters, type Hex, numberToHex, stringToHex } from "viem"

/** The P-256 group order and its half. */
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n
const HALF_N = N / 2n

export type PasskeyPublicKey = { qx: Hex; qy: Hex }

export type PasskeyAssertion = {
  r: bigint
  s: bigint
  authenticatorData: Hex
  clientDataJSON: string
}

/** Moves `s` into the lower half, as the contract requires. */
export const lowS = (s: bigint) => (s > HALF_N ? N - s : s)

/** The account's signature for one assertion. */
export function encodePasskeySignature(key: PasskeyPublicKey, a: PasskeyAssertion): Hex {
  const challengeIndex = a.clientDataJSON.indexOf('"challenge":"')
  const typeIndex = a.clientDataJSON.indexOf('"type":"webauthn.get"')
  if (challengeIndex < 0 || typeIndex < 0)
    throw new Error("clientDataJSON has no challenge or type")
  return concat([
    key.qx,
    key.qy,
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "bytes" },
        { type: "string" },
      ],
      [
        numberToHex(a.r, { size: 32 }),
        numberToHex(lowS(a.s), { size: 32 }),
        BigInt(challengeIndex),
        BigInt(typeIndex),
        a.authenticatorData,
        a.clientDataJSON,
      ],
    ),
  ])
}

/** The fields of a browser assertion (`AuthenticationResponseJSON.response`, base64url). */
export type BrowserAssertion = {
  authenticatorData: string
  clientDataJSON: string
  signature: string
}

/** A browser's WebAuthn assertion → r, s (low), authenticatorData and the exact clientDataJSON text. */
export function fromBrowserAssertion(response: BrowserAssertion): PasskeyAssertion {
  const der = Base64.toBytes(response.signature)
  const { r, s } = Signature.fromDerBytes(der)
  return {
    r,
    s: lowS(s),
    authenticatorData: bytesToHex(Base64.toBytes(response.authenticatorData)),
    clientDataJSON: new TextDecoder().decode(Base64.toBytes(response.clientDataJSON)),
  }
}

/**
 * A signature with the real shape and a junk assertion, for gas estimation: the account's failed check costs a
 * full P-256 verification on purpose (AGENTS.md), so the estimate holds for the real one.
 */
export function stubPasskeySignature(key: PasskeyPublicKey, rpId: string, origin: string): Hex {
  // Chrome sometimes adds a long extra key to clientDataJSON; the stub carries one as long, so it costs the most.
  const extra = `,"other_keys_can_be_added_here":"${"x".repeat(80)}"`
  const clientDataJSON = `{"type":"webauthn.get","challenge":"${"A".repeat(43)}","origin":"${origin}","crossOrigin":false${extra}}`
  // rpIdHash (32) ‖ flags UP|UV ‖ signCount (4)
  const authenticatorData = concat([
    stringToHex(rpId.padEnd(32, "\0").slice(0, 32)),
    "0x05",
    "0x00000000",
  ])
  return encodePasskeySignature(key, {
    r: 1n,
    s: 1n,
    authenticatorData,
    clientDataJSON,
  })
}

/** A challenge (a 32-byte hash) in the form WebAuthn options carry it: base64url without padding. */
export const challengeFromHash = (hash: Hex) => Base64.fromHex(hash, { url: true, pad: false })

/**
 * Checks an assertion off chain exactly as the account will on chain: the challenge is `hash`, user verification is
 * required, and the origin in clientDataJSON is the one allowed origin.
 */
export function verifyPasskeySignature(
  key: PasskeyPublicKey,
  hash: Hex,
  a: PasskeyAssertion,
  expect: { origin: string },
): boolean {
  let client: { origin?: string; type?: string }
  try {
    client = JSON.parse(a.clientDataJSON) as { origin?: string; type?: string }
  } catch {
    return false
  }
  if (client.origin !== expect.origin || client.type !== "webauthn.get") return false
  const challengeIndex = a.clientDataJSON.indexOf('"challenge":"')
  const typeIndex = a.clientDataJSON.indexOf('"type":"webauthn.get"')
  if (challengeIndex < 0 || typeIndex < 0) return false
  try {
    return WebAuthnP256.verify({
      challenge: hash,
      publicKey: PublicKey.from({ prefix: 4, x: BigInt(key.qx), y: BigInt(key.qy) }),
      signature: { r: a.r, s: lowS(a.s) },
      metadata: {
        authenticatorData: a.authenticatorData,
        clientDataJSON: a.clientDataJSON,
        challengeIndex,
        typeIndex,
        userVerificationRequired: true,
      },
    })
  } catch {
    return false
  }
}
