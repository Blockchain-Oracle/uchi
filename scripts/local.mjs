#!/usr/bin/env node
// Runs one of Uchi's processes on this machine with the environment the deployed one gets, read from ~/.uchi/ in
// this process only: keys never reach a command line, a log or a file. Usage: node scripts/local.mjs web|worker|indexer
// Never run the worker here while the deployed worker runs: they would share keys and nonces.
import { spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

const dir = join(homedir(), ".uchi")
const envFile = (name) =>
  Object.fromEntries(
    readFileSync(join(dir, name), "utf8")
      .split("\n")
      .filter((l) => /^[A-Z_][A-Z0-9_]*=/.test(l))
      .map((l) => {
        const i = l.indexOf("=")
        return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, "")]
      }),
  )
const key = (file) => JSON.parse(readFileSync(join(dir, file), "utf8")).data[0].private_key
const text = (file) => readFileSync(join(dir, file), "utf8").trim()

const which = process.argv[2]
const common = {
  ...envFile("local-postgres.env"),
  ...envFile("app.env"),
  WEBAUTHN_RP_ID: "localhost",
  APP_ORIGIN: "http://localhost:3300",
  SITE_ORIGIN: "http://localhost:3300",
}
const vtpass = Object.fromEntries(
  Object.entries(envFile("providers.env")).filter(([k]) => k.startsWith("VTPASS_")),
)
const roles = {
  web: {
    ...vtpass,
    QUOTER_KEY: key("quoter.json"),
    PAYMASTER_SIGNER_KEY: key("paymaster-signer.json"),
    // S05: the web puts an AI app's key address in its allowance (the public side only) and serves MCP here
    AGENT_KEYS_XPUB: text("agent-keys.xpub"),
    MCP_ENDPOINT: "http://localhost:3300/api/mcp",
  },
  worker: {
    ...vtpass,
    FULFILLER_KEY: key("fulfiller.json"),
    REFUNDER_KEY: key("refunder.json"),
    TREASURY_KEY: key("treasury.json"),
    SETTLEMENT_KEY: key("settlement.json"),
    // the relayer's lane is the worker's since S04: wallet payments and public reclaims go through its queue
    RELAYER_KEY: key("relayer.json"),
    // S05: AI apps' pays and stops are signed with their own keys, derived here only
    AGENT_KEY_MASTER: text("agent-master.key"),
  },
  indexer: { DATABASE_SCHEMA: "i_local" },
}
const commands = {
  web: ["pnpm", ["--filter", "@uchi/web", "dev"]],
  worker: ["pnpm", ["--filter", "@uchi/worker", "start"]],
  indexer: [
    "pnpm",
    [
      "--filter",
      "@uchi/indexer",
      "exec",
      "ponder",
      "start",
      "--schema",
      "i_local",
      "--views-schema",
      "ponder",
      "--port",
      "42069",
    ],
  ],
}
if (!commands[which]) {
  console.error("usage: node scripts/local.mjs web|worker|indexer")
  process.exit(2)
}
const [cmd, args] = commands[which]
const child = spawn(cmd, args, {
  stdio: "inherit",
  env: { ...process.env, ...common, ...roles[which] },
})
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig))
child.on("exit", (code) => process.exit(code ?? 0))
