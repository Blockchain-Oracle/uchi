import { joinClaim } from "@uchi/services"
import { cookies } from "next/headers"
import { json } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { setSession } from "@/lib/server/session"

/** The new device asks where its join stands; once added on Aevum it is signed in here (the claim is used up). */
export async function GET(): Promise<Response> {
  const jar = await cookies()
  const claim = jar.get("uchi_join")?.value
  if (!claim) return json({ kind: "gone" })
  const r = await joinClaim(db(), claim)
  if (r.kind === "signed-in") {
    await setSession(r.signedIn.sessionToken, r.signedIn.accountId)
    jar.delete("uchi_join")
    return json({ kind: "signed-in" })
  }
  if (r.kind === "gone") jar.delete("uchi_join")
  return json(r)
}
