import { SignInVerifyRequest } from "@uchi/api"
import { nameDevice, verifySignIn } from "@uchi/services"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { meOf } from "@/lib/server/me"
import { setSession } from "@/lib/server/session"

export async function POST(req: Request): Promise<Response> {
  const b = await body(req, SignInVerifyRequest)
  if (b instanceof Response) return b
  const r = await verifySignIn(db(), b.challengeId, b.response as never)
  if ("error" in r) return problem(400, r.error)
  await setSession(r.sessionToken, r.accountId)
  await nameDevice(db(), r.credentialId, req.headers.get("user-agent")).catch(() => undefined)
  return json(
    await meOf(
      { accountId: r.accountId, address: r.address, recipientSalt: "0x", contactPhone: null },
      true,
    ),
  )
}
