#!/usr/bin/env node
// Fails if any contract compiled from src/ (init or runtime code) uses an opcode Aevum's Shanghai EVM lacks.
// Adapted from the Aevum starter kit's tools/check-shanghai.mjs (MIT, PQA Labs; see CREDITS.md).
//   node scripts/check-shanghai.mjs out              every src/ artifact in Foundry's out/
//   node scripts/check-shanghai.mjs --code 0x6080…   one bytecode (used on deployed contracts)
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

const CANCUN_ONLY = { 73: "BLOBHASH", 74: "BLOBBASEFEE", 92: "TLOAD", 93: "TSTORE", 94: "MCOPY" }

// Walk real instructions, skipping PUSH data and (when the code ends with it) the trailing CBOR metadata.
// `skip` lists byte ranges that are another contract's creation code carried as data (a factory's CREATE2 child):
// it never runs here, and it is checked on its own.
export function findBad(hex, { metadata = true, skip = [] } = {}) {
  const code = Buffer.from(hex.replace(/^0x/, ""), "hex")
  if (code.length === 0) return []
  const metaLen = metadata && code.length >= 2 ? code.readUInt16BE(code.length - 2) + 2 : 0
  const end = metaLen < code.length ? code.length - metaLen : code.length
  const bad = []
  for (let i = 0; i < end; i++) {
    const range = skip.find(([from]) => from === i)
    if (range) {
      i = range[1] - 1
      continue
    }
    const op = code[i]
    if (CANCUN_ONLY[op]) bad.push(`${CANCUN_ONLY[op]} at byte ${i}`)
    if (op >= 0x60 && op <= 0x7f) i += op - 0x5f
  }
  return bad
}

/** Where another src/ contract's creation code sits inside this code, as byte ranges. */
function embedded(hex, children) {
  const body = hex.replace(/^0x/, "")
  const out = []
  for (const child of children) {
    const c = child.replace(/^0x/, "")
    if (c.length < 200) continue
    for (let at = body.indexOf(c); at >= 0; at = body.indexOf(c, at + c.length))
      if (at % 2 === 0) out.push([at / 2, (at + c.length) / 2])
  }
  return out
}

function* artifacts(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* artifacts(p)
    else if (name.endsWith(".json")) yield p
  }
}

/** Every src/ contract compiled in `dir`, with where its sources came from. */
function compiled(dir) {
  const out = []
  if (!existsSync(dir)) return out
  for (const file of artifacts(dir)) {
    if (file.includes("build-info")) continue
    const a = JSON.parse(readFileSync(file, "utf8"))
    const source = Object.keys(a.metadata?.settings?.compilationTarget ?? {})[0] ?? ""
    if (source.startsWith("src/")) out.push({ a, source })
  }
  return out
}

if (process.argv[2] === "--code") {
  // live code: a factory carries its child's creation code as data, checked from out/ on its own
  const code = process.argv[3] ?? ""
  const children = compiled("out").map(({ a }) => a.bytecode?.object ?? "0x")
  const bad = findBad(code, { skip: embedded(code, children) })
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
const ours = compiled(outDir)
const creations = ours.map(({ a }) => a.bytecode?.object ?? "0x")
for (const { a, source } of ours) {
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
    const own = a.bytecode?.object ?? ""
    const bad = findBad(hex, {
      metadata,
      skip: embedded(
        hex,
        creations.filter((c) => c !== own),
      ),
    })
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
