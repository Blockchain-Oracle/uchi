#!/usr/bin/env node
// The Claude Code plugin (plugins/claude-code/uchi): zipped to public/plugins/uchi.zip, with the marketplace that points
// at it in public/marketplace.json (its SHA-256 included). Claude Code fetches both from mcp.uchipay.xyz:
//   /plugin marketplace add https://mcp.uchipay.xyz/marketplace.json
// Run after changing the plugin: pnpm --filter web plugin
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const web = join(dirname(fileURLToPath(import.meta.url)), "..")
const dir = join(web, "plugins/claude-code/uchi")
const zip = join(web, "public/plugins/uchi.zip")
const manifest = JSON.parse(readFileSync(join(dir, ".claude-plugin/plugin.json"), "utf8"))

// the same bytes every time: fixed file times, no extra attributes
const fixed = new Date("2026-12-10T00:00:00Z")
utimesSync(join(dir, ".claude-plugin/plugin.json"), fixed, fixed)
utimesSync(join(dir, ".claude-plugin"), fixed, fixed)
rmSync(zip, { force: true })
execFileSync("zip", ["-X", "-q", "-r", zip, ".claude-plugin"], { cwd: dir })

const sha256 = createHash("sha256").update(readFileSync(zip)).digest("hex")
const marketplace = {
  name: "uchi",
  owner: { name: "Uchi", url: "https://uchipay.xyz" },
  description:
    "Uchi for Claude Code: pay bills back home and buy with its own card, inside the allowance you set.",
  plugins: [
    {
      name: manifest.name,
      description: manifest.description,
      version: manifest.version,
      homepage: manifest.homepage,
      source: { source: "archive", url: "https://mcp.uchipay.xyz/plugins/uchi.zip", sha256 },
    },
  ],
}
writeFileSync(join(web, "public/marketplace.json"), `${JSON.stringify(marketplace, null, 2)}\n`)
console.log(
  `uchi plugin: public/plugins/uchi.zip (${sha256.slice(0, 12)}…), public/marketplace.json`,
)
