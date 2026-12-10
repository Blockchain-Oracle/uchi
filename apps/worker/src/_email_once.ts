// One send pass against the local database (Resend's test address only); writes each email's HTML for a look.
import { readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"

const envOf = (f: string) =>
  Object.fromEntries(
    readFileSync(`${homedir()}/.uchi/${f}`, "utf8")
      .split("\n")
      .filter((l) => l.includes("="))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]),
  )
Object.assign(process.env, envOf("local-postgres.env"), envOf("app.env"), {
  APP_ORIGIN: "http://localhost:3300/app",
  SITE_ORIGIN: "https://uchipay.xyz",
  RESEND_API_KEY: readFileSync(`${homedir()}/.uchi/resend.key`, "utf8").trim(),
})
const { makeDb, email, emailAddress } = await import("@uchi/db")
const { previewEmail, sendDueEmails } = await import("@uchi/services")
const { eq } = await import("drizzle-orm")
const { sql, db } = makeDb(process.env.DATABASE_URL ?? "")
const rows = await db
  .select({ id: email.id, kind: email.kind, to: emailAddress.address })
  .from(email)
  .innerJoin(emailAddress, eq(emailAddress.id, email.addressId))
  .where(eq(email.status, "pending"))
for (const r of rows) {
  if (!r.to.endsWith("@resend.dev")) throw new Error("local test sends only to resend.dev")
  const p = await previewEmail(db, r.id)
  if (p) writeFileSync(`${process.argv[2]}/email-${r.kind}.html`, p.html)
  console.log(r.kind, "→", r.to, "|", p?.subject)
}
if (process.argv[3] === "send") console.log("sent:", await sendDueEmails(db))
await sql.end()
