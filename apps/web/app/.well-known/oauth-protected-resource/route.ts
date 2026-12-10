import { protectedResourceMetadata } from "@uchi/services"
import { connection } from "next/server"
import { preflight, publicJson } from "@/lib/server/oauth"

/** RFC 9728 at the root, for clients that don't add the path: the same document as …/oauth-protected-resource/mcp. */
export async function GET(): Promise<Response> {
  await connection()
  return publicJson(protectedResourceMetadata())
}

export const OPTIONS = preflight
