// A software passkey for the walk: the same WebAuthn assertion a phone makes (clientDataJSON, authenticatorData,
// P-256 over SHA-256), in the format BillAccount reads: qx ‖ qy ‖ abi.encode(r, s, challengeIndex, typeIndex,
// authenticatorData, clientDataJSON). S02 replaces this with the browser's own passkey.
import { APP_ORIGIN, EIP712_DOMAINS, WEBAUTHN_RP_ID } from "@uchi/config"
import { Base64, P256 } from "ox"
import {
  type Address,
  concat,
  encodeAbiParameters,
  type Hex,
  keccak256,
  numberToHex,
  sha256,
  stringToHex,
  toHex,
} from "viem"

/** User present (0x01) and user verified (0x04): BillAccount requires both. */
const UP_UV = "0x05"

export type Passkey = { privateKey: Hex; qx: Hex; qy: Hex }

export function passkeyOf(privateKey: Hex): Passkey {
  const pub = P256.getPublicKey({ privateKey })
  return { privateKey, qx: numberToHex(pub.x, { size: 32 }), qy: numberToHex(pub.y, { size: 32 }) }
}

/** A WebAuthn assertion over `hash` (the challenge), as BillAccount verifies it. */
export function webauthnSign(key: Passkey, hash: Hex): Hex {
  const clientDataJSON = `{"type":"webauthn.get","challenge":"${Base64.fromHex(hash, { url: true, pad: false })}","origin":"${APP_ORIGIN}","crossOrigin":false}`
  const authenticatorData = concat([sha256(stringToHex(WEBAUTHN_RP_ID)), UP_UV, "0x00000000"])
  const digest = sha256(concat([authenticatorData, sha256(stringToHex(clientDataJSON))]))
  const { r, s } = P256.sign({ payload: digest, privateKey: key.privateKey, hash: false })
  const challengeIndex = BigInt(clientDataJSON.indexOf('"challenge":"'))
  const typeIndex = BigInt(clientDataJSON.indexOf('"type":"webauthn.get"'))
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
        numberToHex(r, { size: 32 }),
        numberToHex(s, { size: 32 }),
        challengeIndex,
        typeIndex,
        authenticatorData,
        clientDataJSON,
      ],
    ),
  ])
}

/**
 * An ERC-7739 signature: what the account accepts through ERC-1271 for an app's EIP-712 message. The passkey signs
 * the message nested in a `TypedDataSign` on the account's own domain, so the same passkey's signature can't be
 * replayed on another account or chain.
 * @param appSeparator the app's EIP-712 domain separator
 * @param contentsHash the message's struct hash
 * @param contentsType the message's type string, e.g. `Allowance(address account,...)`
 */
export function erc7739Sign(
  key: Passkey,
  account: Address,
  chainId: number,
  appSeparator: Hex,
  contentsHash: Hex,
  contentsType: string,
): Hex {
  const contentsName = contentsType.slice(0, contentsType.indexOf("("))
  const typehash = keccak256(
    stringToHex(
      `TypedDataSign(${contentsName} contents,string name,string version,uint256 chainId,address verifyingContract,bytes32 salt)${contentsType}`,
    ),
  )
  const domainBytes = encodeAbiParameters(
    [
      { type: "bytes32" },
      { type: "bytes32" },
      { type: "uint256" },
      { type: "address" },
      { type: "bytes32" },
    ],
    [
      keccak256(stringToHex(EIP712_DOMAINS.account.name)),
      keccak256(stringToHex(EIP712_DOMAINS.account.version)),
      BigInt(chainId),
      account,
      `0x${"00".repeat(32)}`,
    ],
  )
  const structHash = keccak256(concat([typehash, contentsHash, domainBytes]))
  const hash = keccak256(concat(["0x1901", appSeparator, structHash]))
  const typeBytes = stringToHex(contentsType)
  return concat([
    webauthnSign(key, hash),
    appSeparator,
    contentsHash,
    typeBytes,
    toHex((typeBytes.length - 2) / 2, { size: 2 }),
  ])
}
