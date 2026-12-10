import { JoinVerifyRequest } from "@uchi/api"
import { joinVerify } from "@uchi/services"
import { cookies } from "next/headers"
import { body, json, limited, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"

const JOIN_COOKIE = "uchi_join"

/**
 * The new device made its passkey: kept waiting until the other device adds it on Aevum. This browser alone holds
 * the claim (an httpOnly cookie) that signs it in once that is mined.
 */
export async function POST(req: Request): Promise<Response> {
  if (limited(req, "join-verify", 10)) return problem(429, "slow-down")
  const b = await body(req, JoinVerifyRequest)
  if (b instanceof Response) return b
  const r = await joinVerify(
    db(),
    b.code,
    b.challengeId,
    b.response as never,
    req.headers.get("user-agent"),
  )
  if (r.kind !== "joined") return json(r)
  ;(await cookies()).set(JOIN_COOKIE, r.claim, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 20 * 60,
  })
  return json({ kind: "joined", match: r.match })
}
