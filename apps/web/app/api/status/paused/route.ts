import { appPauses } from "@uchi/services"
import { json } from "@/lib/server/api"
import { db } from "@/lib/server/db"

/** Is paying or card purchases paused now? The app's band asks every minute. */
export async function GET(): Promise<Response> {
  const s = await appPauses(db()).catch(() => null)
  return json(s ?? { paying: false, cards: false })
}
