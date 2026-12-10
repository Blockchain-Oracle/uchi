import { BILL_KINDS, type BillKind } from "@uchi/config"
import { catalogueService, catalogueVariation } from "@uchi/db"
import { shownMinKobo } from "@uchi/services"
import { asc, eq, inArray } from "drizzle-orm"
import { json, problem } from "@/lib/server/api"
import { db } from "@/lib/server/db"

/** The billers of one kind and their plans, as the catalogue last read them. */
export async function GET(req: Request): Promise<Response> {
  const kind = new URL(req.url).searchParams.get("kind") as BillKind | null
  if (!kind || !BILL_KINDS.includes(kind)) return problem(400, "kind")
  const services = await db().select().from(catalogueService).where(eq(catalogueService.kind, kind))
  const ids = new Set(services.map((s) => s.serviceId))
  const plans =
    kind === "electricity" || kind === "airtime" || ids.size === 0
      ? []
      : await db()
          .select()
          .from(catalogueVariation)
          .where(inArray(catalogueVariation.serviceId, [...ids]))
          .orderBy(asc(catalogueVariation.kobo))
  return json({
    services: services.map((s) => ({
      serviceId: s.serviceId,
      name: s.name,
      minKobo: shownMinKobo(s.serviceId, s.minKobo)?.toString() ?? null,
      maxKobo: s.maxKobo?.toString() ?? null,
      up: s.up,
      on: s.on,
      offReason: s.on ? null : s.offReason,
    })),
    plans: plans
      .filter((p) => ids.has(p.serviceId))
      .map((p) => ({
        serviceId: p.serviceId,
        code: p.code,
        name: p.name,
        kobo: p.kobo.toString(),
        fixed: p.fixed,
      })),
  })
}
