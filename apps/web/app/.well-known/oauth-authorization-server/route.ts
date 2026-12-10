import { authorizationServerMetadata } from "@uchi/services"
import { connection } from "next/server"
import { preflight, publicJson } from "@/lib/server/oauth"

/** RFC 8414: where AI apps sign in to Uchi. */
export async function GET(): Promise<Response> {
  await connection()
  return publicJson(authorizationServerMetadata())
}

export const OPTIONS = preflight
