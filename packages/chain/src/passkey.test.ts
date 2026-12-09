import assert from "node:assert/strict"
import { test } from "node:test"
import { Base64, Bytes, Hex as OxHex, P256, PublicKey, Signature, WebAuthnP256 } from "ox"
import {
  concat,
  decodeAbiParameters,
  type Hex,
  numberToHex,
  sha256,
  slice,
  stringToHex,
} from "viem"
import { encodePasskeySignature, fromBrowserAssertion, lowS } from "./passkey.ts"

const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n

/** What a phone sends for one assertion, made with a software key (DER signature, base64url fields). */
function browserAssertion(privateKey: Hex, challenge: Hex, forceHighS: boolean) {
  const clientDataJSON = `{"type":"webauthn.get","challenge":"${Base64.fromHex(challenge, { url: true, pad: false })}","origin":"https://app.uchipay.xyz","crossOrigin":false}`
  const authenticatorData = concat([sha256(stringToHex("uchipay.xyz")), "0x05", "0x00000001"])
  const digest = sha256(concat([authenticatorData, sha256(stringToHex(clientDataJSON))]))
  const sig = P256.sign({ payload: digest, privateKey, hash: false })
  const s = forceHighS ? N - sig.s : sig.s
  const der = Signature.toDerBytes({ r: sig.r, s, yParity: 0 })
  return {
    authenticatorData: Base64.fromHex(authenticatorData, { url: true, pad: false }),
    clientDataJSON: Base64.fromString(clientDataJSON, { url: true, pad: false }),
    signature: Base64.fromBytes(der, { url: true, pad: false }),
  }
}

test("a browser assertion becomes the account's signature, low-s, and verifies", () => {
  const privateKey = OxHex.fromBytes(Bytes.random(32))
  const pub = P256.getPublicKey({ privateKey })
  const key = { qx: numberToHex(pub.x, { size: 32 }), qy: numberToHex(pub.y, { size: 32 }) }
  const challenge = sha256(stringToHex("a user operation")) as Hex

  for (const high of [false, true]) {
    const a = fromBrowserAssertion(browserAssertion(privateKey, challenge, high))
    assert.ok(a.s <= N / 2n, "s is in the lower half")
    const encoded = encodePasskeySignature(key, a)
    assert.equal(slice(encoded, 0, 32), key.qx)
    const [r, s, challengeIndex, typeIndex, authenticatorData, clientDataJSON] =
      decodeAbiParameters(
        [
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "uint256" },
          { type: "uint256" },
          { type: "bytes" },
          { type: "string" },
        ],
        slice(encoded, 64),
      )
    const ok = WebAuthnP256.verify({
      challenge,
      publicKey: PublicKey.from({ prefix: 4, x: pub.x, y: pub.y }),
      signature: { r: BigInt(r), s: BigInt(s) },
      metadata: {
        authenticatorData,
        clientDataJSON,
        challengeIndex: Number(challengeIndex),
        typeIndex: Number(typeIndex),
        userVerificationRequired: true,
      },
    })
    assert.ok(ok, `verifies (high-s input: ${high})`)
  }
  assert.equal(lowS(N - 1n), 1n)
})
