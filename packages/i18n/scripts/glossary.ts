/**
 * The glossary check (product spec § Words): words people see never use the banned names.
 * Runs over every message (`src/en.ts` and `src/en-app.ts`). A key may allow a word only through `ALLOWED` below.
 */
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { fr } from "../src/fr.ts"
import { messages } from "../src/index.ts"
import { sw } from "../src/sw.ts"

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
const ALLOWED: Partial<Record<keyof typeof messages, readonly string[]>> = {
  // Add money names the token people send, as the voice rules allow there
  "add.receive": ["tUSD8"],
  // paying an invoice by transfer names the token the payer's wallet sends, as Add money does
  "i.transfer.line": ["tUSD8"],
  "print.howTo.transfer": ["tUSD8"],
  // Send names the token too: the address may be a wallet that only knows tUSD8
  "send.network": ["tUSD8"],
  // the ops console is for operators: each key's gas is what they watch
  "ops.balance.gas": ["gas"],
}

/**
 * "Invoice" is a word for a bill for your own work (S06b, acceptance/S06b.md D-S06b-14). It stays wrong for a pay
 * link, a bill, a sticker or a payment: those keys may never say it.
 */
const INVOICE_FREE = /^(p|link|links|ask|bill|bills|sticker|t|tap|pay|payment|payments|receipt)\./
const BANNED_IN_BILLS = ["invoice", "invoices"]

const failures: string[] = []
for (const [key, text] of Object.entries(messages) as [keyof typeof messages, string][]) {
  if (INVOICE_FREE.test(key)) {
    for (const word of BANNED_IN_BILLS) {
      const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])${word}($|[^\\p{L}\\p{N}])`, "iu")
      if (pattern.test(text)) failures.push(`${key}: "${word}" in a bill's words: "${text}"`)
    }
  }
  for (const word of BANNED) {
    if (ALLOWED[key]?.includes(word)) continue
    const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])${word}($|[^\\p{L}\\p{N}])`, "iu")
    if (pattern.test(text)) failures.push(`${key}: "${word}" in "${text}"`)
  }
}

/*
 * French and Swahili (acceptance/S07.md D-S07-11): each message keeps exactly the English one's {placeholders} (a
 * dropped one loses a value, an invented one shows its braces), and the names that read the same in every language
 * stay out of them too.
 */
const SAME_IN_EVERY_LANGUAGE = [
  "USDC",
  "stablecoin",
  "tUSD8",
  "testnet",
  "sandbox",
  "WebAuthn",
  "nonce",
  "MCP client",
]
const placeholders = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .sort()
    .join(",")
for (const [name, words] of [
  ["fr", fr],
  ["sw", sw],
] as const) {
  for (const [key, text] of Object.entries(words) as [keyof typeof messages, string][]) {
    const english = messages[key]
    if (placeholders(text) !== placeholders(english)) {
      failures.push(
        `${name} ${key}: {${placeholders(text)}} where English has {${placeholders(english)}}`,
      )
    }
    for (const word of SAME_IN_EVERY_LANGUAGE) {
      if (ALLOWED[key]?.includes(word)) continue
      const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])${word}($|[^\\p{L}\\p{N}])`, "iu")
      if (pattern.test(text)) failures.push(`${name} ${key}: "${word}" in "${text}"`)
    }
  }
}

/*
 * Words in the web app's source that skip the messages: a text node between tags, or a label, placeholder or title
 * written as a literal. The kit gallery (`/dev`, for the team only) is left out.
 */
const WEB = join(import.meta.dirname, "../../../apps/web")
const SKIP = ["components/app/dev", "app/app/dev", "node_modules", ".next"]
const LITERAL = [
  />\s*([A-Za-z][A-Za-z ,.'’?!-]*[A-Za-z.?!])\s*</g,
  /\b(?:aria-label|placeholder|title|alt)="([^"]*[A-Za-z]{2}[^"]*)"/g,
]
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    const rel = full.slice(WEB.length + 1)
    if (SKIP.some((s) => rel.startsWith(s))) return []
    if (statSync(full).isDirectory()) return walk(full)
    return name.endsWith(".tsx") ? [full] : []
  })
}
let files = 0
for (const file of [...walk(join(WEB, "app")), ...walk(join(WEB, "components"))]) {
  files++
  const lines = readFileSync(file, "utf8").split("\n")
  lines.forEach((line, i) => {
    if (line.trim().startsWith("//") || line.trim().startsWith("*")) return
    for (const re of LITERAL) {
      for (const m of line.matchAll(re)) {
        failures.push(
          `${file.slice(WEB.length + 1)}:${i + 1}: "${m[1]}" is written in the code, not in the messages`,
        )
      }
    }
  })
}

if (failures.length > 0) {
  console.error(`Glossary: ${failures.length} banned word(s)\n${failures.join("\n")}`)
  process.exit(1)
}
console.log(
  `Glossary: ${Object.keys(messages).length} messages, no banned words; French and Swahili keep every placeholder; ${files} web files, no words outside the messages`,
)
