import { RegisterVerifyRequest } from "@uchi/api"
import { ensureStarter, nameDevice, verifyRegistration } from "@uchi/services"
import { body, json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { meOf } from "@/lib/server/me"
import { setSession, viewer } from "@/lib/server/session"

export async function POST(req: Request): Promise<Response> {
  const b = await body(req, RegisterVerifyRequest)
  if (b instanceof Response) return b
  const r = await verifyRegistration(db(), b.challengeId, b.response as never)
  if ("error" in r) return problem(400, r.error)
  await setSession(r.sessionToken, r.accountId)
  await nameDevice(db(), r.credentialId, req.headers.get("user-agent")).catch(() => undefined)
  // the starter dollars are their own step: reserved now, sent by the worker, shown once mined
  await ensureStarter(db(), r.accountId, r.credentialId)
  const v = await viewer()
  return json(
    await meOf(
      v ?? { accountId: r.accountId, address: r.address, recipientSalt: "0x", contactPhone: null },
    ),
  )
}
