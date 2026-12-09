import { json } from "@/lib/server/api"
import { meOf } from "@/lib/server/me"
import { viewer } from "@/lib/server/session"

export async function GET(): Promise<Response> {
  return json(await meOf(await viewer()))
}
