import { holderView } from "@uchi/services"
import { json } from "@/lib/server/api"
import { db } from "@/lib/server/db"
import { held } from "./held"

/** The holder's page: the card, what's left until the reset, and the purchases made while they hold it. */
export async function GET(_req: Request, ctx: { params: Promise<{ share: string }> }) {
  const h = await held(ctx)
  if (h instanceof Response) return h
  return json(await holderView(db(), h))
}
