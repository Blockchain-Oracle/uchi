/**
 * The glossary check (product spec § Words): words people see never use the banned names.
 * Runs over every message in `src/en.ts`. A key may allow a word only through `ALLOWED` below.
 */
import { en } from "../src/en.ts"

const BANNED: readonly string[] = [
  "USDC",
  "stablecoin",
  "tUSD8",
  "order",
  "transaction",
  "tx",
  "escrowed",
  "locked",
  "released",
  "settled",
  "fulfilled",
  "reversed",
  "returned",
  "recipient",
  "beneficiary",
  "invoice",
  "payment request",
  "NFC tag",
  "standing order",
  "mandate",
  "spend permission",
  "session key",
  "MCP client",
  "agent host",
  "testnet",
  "sandbox",
  "merchant-verify",
  "biometrics",
  "WebAuthn",
  "gas",
  "nonce",
  "user operation",
]

/** Key → words it may use (for example tUSD8 in Add money and Send). */
const ALLOWED: Partial<Record<keyof typeof en, readonly string[]>> = {}

const failures: string[] = []
for (const [key, text] of Object.entries(en) as [keyof typeof en, string][]) {
  for (const word of BANNED) {
    if (ALLOWED[key]?.includes(word)) continue
    const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])${word}($|[^\\p{L}\\p{N}])`, "iu")
    if (pattern.test(text)) failures.push(`${key}: "${word}" in "${text}"`)
  }
}

if (failures.length > 0) {
  console.error(`Glossary: ${failures.length} banned word(s)\n${failures.join("\n")}`)
  process.exit(1)
}
console.log(`Glossary: ${Object.keys(en).length} messages, no banned words`)
