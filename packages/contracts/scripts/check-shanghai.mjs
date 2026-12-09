#!/usr/bin/env node
// Fails if any contract compiled from src/ (init or runtime code) uses an opcode Aevum's Shanghai EVM lacks.
// Adapted from the Aevum starter kit's tools/check-shanghai.mjs (MIT, PQA Labs; see CREDITS.md).
//   node scripts/check-shanghai.mjs out              every src/ artifact in Foundry's out/
//   node scripts/check-shanghai.mjs --code 0x6080…   one bytecode (used on deployed contracts)
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

const CANCUN_ONLY = { 73: "BLOBHASH", 74: "BLOBBASEFEE", 92: "TLOAD", 93: "TSTORE", 94: "MCOPY" }

// Walk real instructions, skipping PUSH data and (when the code ends with it) the trailing CBOR metadata.
export function findBad(hex, { metadata = true } = {}) {
  const code = Buffer.from(hex.replace(/^0x/, ""), "hex")
  if (code.length === 0) return []
  const metaLen = metadata && code.length >= 2 ? code.readUInt16BE(code.length - 2) + 2 : 0
  const end = metaLen < code.length ? code.length - metaLen : code.length
  const bad = []
  for (let i = 0; i < end; i++) {
    const op = code[i]
    if (CANCUN_ONLY[op]) bad.push(`${CANCUN_ONLY[op]} at byte ${i}`)
    if (op >= 0x60 && op <= 0x7f) i += op - 0x5f
  }
  return bad
}

function* artifacts(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* artifacts(p)
    else if (name.endsWith(".json")) yield p
  }
}

if (process.argv[2] === "--code") {
  const bad = findBad(process.argv[3] ?? "")
  if (bad.length) {
    console.error(`✗ ${bad.join(", ")}`)
    process.exit(1)
  }
  console.log("✓ Shanghai-safe")
  process.exit(0)
}

const outDir = process.argv[2] ?? "out"
let checked = 0
let failed = 0
for (const file of artifacts(outDir)) {
  if (file.includes("build-info")) continue
  const a = JSON.parse(readFileSync(file, "utf8"))
  const source = Object.keys(a.metadata?.settings?.compilationTarget ?? {})[0] ?? ""
  if (!source.startsWith("src/")) continue
  const runtime = a.deployedBytecode?.object ?? "0x"
  const creation = a.bytecode?.object ?? "0x"
  // Creation code is init code, then the runtime (scanned on its own), then data the init code copies with
  // CODECOPY and never runs (via-IR appends 32-byte constants there). Only the init code executes at deploy.
  const runtimeAt = runtime.length > 2 ? creation.indexOf(runtime.slice(2)) : -1
  const initCode = runtimeAt > 0 ? creation.slice(0, runtimeAt) : creation
  for (const [kind, hex, metadata] of [
    ["runtime", runtime, true],
    ["init", initCode, runtimeAt <= 0],
  ]) {
    if (!hex || hex === "0x") continue
    checked++
    const bad = findBad(hex, { metadata })
    if (bad.length) {
      failed++
      console.error(`✗ ${source} (${kind}): ${bad.join(", ")}`)
    }
  }
}
if (checked === 0) {
  console.error(`No artifacts from src/ found in ${outDir}. Run \`forge build\` first.`)
  process.exit(1)
}
if (failed) {
  console.error(
    '\nThese opcodes do not exist on Aevum. Keep evm_version = "shanghai" and the OpenZeppelin patch.',
  )
  process.exit(1)
}
console.log(`✓ ${checked} bytecode blobs checked: Shanghai-safe.`)
