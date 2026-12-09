#!/usr/bin/env node
// Makes OpenZeppelin Contracts 5.7.0 compile for Aevum's Shanghai EVM, which has no MCOPY.
// Every inline-assembly `mcopy(dst, src, len)` becomes `memmove(dst, src, len)`, a Yul function defined in the
// same assembly block (its names carry an mm_ prefix: Yul functions may not shadow Solidity locals) that copies exactly `len` bytes with mcopy's overlap rules: forward when dst <= src,
// backward when dst > src, whole words first and the odd bytes merged under a mask, so it never writes past
// dst + len. The result is committed as a pnpm patch (patches/@openzeppelin__contracts@5.7.0.patch).
//
// Usage: node scripts/patch-oz-mcopy.mjs <openzeppelin contracts dir>
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const MEMMOVE = `
            // Uchi patch for Shanghai (no MCOPY): copies len bytes from src to dst exactly as mcopy does.
            function memmove(mm_dst, mm_src, mm_len) {
                switch gt(mm_dst, mm_src)
                case 0 {
                    let mm_i := 0
                    for {} iszero(gt(add(mm_i, 0x20), mm_len)) { mm_i := add(mm_i, 0x20) } {
                        mstore(add(mm_dst, mm_i), mload(add(mm_src, mm_i)))
                    }
                    if lt(mm_i, mm_len) {
                        let mm_keep := shr(shl(3, sub(mm_len, mm_i)), not(0))
                        let mm_d := add(mm_dst, mm_i)
                        mstore(mm_d, or(and(mload(add(mm_src, mm_i)), not(mm_keep)), and(mload(mm_d), mm_keep)))
                    }
                }
                default {
                    let mm_i := mm_len
                    for {} iszero(lt(mm_i, 0x20)) {} {
                        mm_i := sub(mm_i, 0x20)
                        mstore(add(mm_dst, mm_i), mload(add(mm_src, mm_i)))
                    }
                    if mm_i {
                        let mm_keep := shr(shl(3, mm_i), not(0))
                        mstore(mm_dst, or(and(mload(mm_src), not(mm_keep)), and(mload(mm_dst), mm_keep)))
                    }
                }
            }`

const root = process.argv[2]
if (!root) {
  console.error("Usage: node scripts/patch-oz-mcopy.mjs <openzeppelin contracts dir>")
  process.exit(1)
}

function* solidityFiles(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* solidityFiles(p)
    else if (name.endsWith(".sol")) yield p
  }
}

let sites = 0
for (const file of solidityFiles(root)) {
  const lines = readFileSync(file, "utf8").split("\n")
  const isCall = (line) => /^\s*mcopy\(/.test(line) || /[^/]\s+mcopy\(/.test(line.split("//")[0])
  if (!lines.some(isCall)) continue
  const out = []
  let pendingBlock = -1 // index in `out` of the last `assembly ... {` line not yet given the function
  let blockHasFn = false
  for (const line of lines) {
    if (/^\s*assembly\b.*\{\s*$/.test(line)) {
      out.push(line)
      pendingBlock = out.length - 1
      blockHasFn = false
      continue
    }
    if (isCall(line)) {
      if (pendingBlock < 0) throw new Error(`${file}: mcopy outside a recognised assembly block`)
      if (!blockHasFn) {
        out.splice(pendingBlock + 1, 0, ...MEMMOVE.split("\n").slice(1))
        blockHasFn = true
      }
      out.push(line.replace("mcopy(", "memmove("))
      sites++
      continue
    }
    out.push(line)
  }
  writeFileSync(file, out.join("\n"))
  console.log(`patched ${file}`)
}
console.log(`${sites} mcopy sites replaced`)
