/**
 * Nigeria's billers and plans, read from VTpass's catalogue (hourly, by the worker) into `catalogue_*`. A
 * biller's minimum and maximum, and every plan's price, come only from here, never from code.
 */
import { HOME_KINDS, type HomeKind, NIGERIA_BILLERS } from "@uchi/config"
import { koboFromProvider } from "@uchi/core"
import { catalogueService, catalogueVariation, type Db } from "@uchi/db"
import { and, eq, sql } from "drizzle-orm"
import { vtpass } from "./vtpass.ts"

/** VTpass's category for each of Nigeria's kinds (airtime abroad is read by `abroad.ts`). */
const CATEGORY: Record<HomeKind, string> = {
  electricity: "electricity-bill",
  airtime: "airtime",
  data: "data",
  tv: "tv-subscription",
  exam: "education",
}

/** Services with plans to read. */
const WITH_PLANS = new Set<string>([
  ...NIGERIA_BILLERS.data,
  ...NIGERIA_BILLERS.tv,
  ...NIGERIA_BILLERS.exam,
])

type ServiceAnswer = {
  serviceID?: string
  name?: string
  minimium_amount?: unknown
  maximum_amount?: unknown
}
type VariationAnswer = {
  variation_code?: string
  name?: string
  variation_amount?: unknown
  fixedPrice?: string
}

const naira = (v: unknown): bigint | null => {
  if (typeof v !== "string" && typeof v !== "number") return null
  try {
    return koboFromProvider(v)
  } catch {
    return null
  }
}

export async function refreshCatalogue(db: Db): Promise<{ services: number; variations: number }> {
  let services = 0
  let variations = 0
  for (const kind of HOME_KINDS) {
    const ours = new Set<string>(NIGERIA_BILLERS[kind])
    const answer = await vtpass().services(CATEGORY[kind])
    const content = (answer?.body as { content?: ServiceAnswer[] } | null)?.content ?? []
    for (const s of content) {
      if (!s.serviceID || !ours.has(s.serviceID)) continue
      const row = {
        serviceId: s.serviceID,
        kind,
        name: s.name ?? s.serviceID,
        minKobo: naira(s.minimium_amount),
        maxKobo: naira(s.maximum_amount),
      }
      await db
        .insert(catalogueService)
        .values(row)
        .onConflictDoUpdate({
          target: catalogueService.serviceId,
          set: {
            kind: row.kind,
            name: row.name,
            minKobo: row.minKobo,
            maxKobo: row.maxKobo,
            updatedAt: new Date(),
          },
        })
      services++
      if (!WITH_PLANS.has(s.serviceID)) continue
      const v = await vtpass().variations(s.serviceID)
      const c = (
        v?.body as {
          content?: { variations?: VariationAnswer[]; varations?: VariationAnswer[] }
        } | null
      )?.content
      for (const p of c?.variations ?? c?.varations ?? []) {
        const kobo = naira(p.variation_amount)
        if (!p.variation_code || kobo === null) continue
        await db
          .insert(catalogueVariation)
          .values({
            serviceId: s.serviceID,
            code: p.variation_code,
            name: p.name ?? p.variation_code,
            kobo,
            fixed: (p.fixedPrice ?? "Yes").toLowerCase() === "yes",
          })
          .onConflictDoUpdate({
            target: [catalogueVariation.serviceId, catalogueVariation.code],
            set: {
              name: sql`excluded.name`,
              kobo: sql`excluded.kobo`,
              fixed: sql`excluded.fixed`,
              updatedAt: new Date(),
            },
          })
        variations++
      }
    }
  }
  return { services, variations }
}

export async function serviceRow(db: Db, serviceId: string) {
  const [row] = await db
    .select()
    .from(catalogueService)
    .where(eq(catalogueService.serviceId, serviceId))
  return row ?? null
}

export async function variationRow(db: Db, serviceId: string, code: string) {
  const [row] = await db
    .select()
    .from(catalogueVariation)
    .where(and(eq(catalogueVariation.serviceId, serviceId), eq(catalogueVariation.code, code)))
  return row ?? null
}

export async function plansFor(db: Db, serviceId: string) {
  return db
    .select()
    .from(catalogueVariation)
    .where(eq(catalogueVariation.serviceId, serviceId))
    .orderBy(catalogueVariation.kobo)
}
