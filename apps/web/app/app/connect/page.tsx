import { t } from "@uchi/i18n"
import { connectView, consentCookie } from "@uchi/services"
import type { Metadata } from "next"
import { cookies } from "next/headers"
import { connection } from "next/server"
import { ConnectPage } from "@/components/app/connect/connect-page"
import { db } from "@/lib/server/db"
import { viewer } from "@/lib/server/session"

export function generateMetadata(): Metadata {
  return { title: t("connect.meta"), robots: { index: false } }
}

const ERRORS = new Set(["unknown_app", "bad_redirect", "bad_request", "busy"])
const UUID = /^[0-9a-f-]{36}$/

/**
 * /connect: an AI app's sign-in (`?request=`) or a connection being changed (`?grant=`). The request must have been
 * started in this browser (its cookie, Codex #2); the account that decides first is the only one that can.
 */
export default async function Connect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await connection()
  const q = await searchParams
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined)
  const error = one(q.error)
  const requestId = one(q.request)
  const grantId = one(q.grant)
  if (error && ERRORS.has(error))
    return <ConnectPage view={null} error={error} wrongBrowser={false} />
  const v = await viewer()
  const target = {
    requestId: requestId && UUID.test(requestId) ? requestId : undefined,
    grantId: grantId && UUID.test(grantId) ? grantId : undefined,
  }
  const view =
    target.requestId || target.grantId ? await connectView(db(), v, target).catch(() => null) : null
  const jar = await cookies()
  const wrongBrowser =
    !!target.requestId && jar.get(consentCookie(target.requestId))?.value !== target.requestId
  return <ConnectPage view={view} error={null} wrongBrowser={wrongBrowser} />
}
