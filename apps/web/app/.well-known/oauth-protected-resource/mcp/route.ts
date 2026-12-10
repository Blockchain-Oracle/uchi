import { protectedResourceMetadata } from "@uchi/services"
import { connection } from "next/server"
import { preflight, publicJson } from "@/lib/server/oauth"

/** RFC 9728: https://mcp.uchipay.xyz/mcp signs in with Uchi's app. */
export async function GET(): Promise<Response> {
  await connection()
  return publicJson(protectedResourceMetadata())
}

export const OPTIONS = preflight
