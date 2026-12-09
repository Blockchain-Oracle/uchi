/** One postgres.js pool per process and a Drizzle client over it. Server-only. */
import { drizzle } from "drizzle-orm/postgres-js"
import postgres from "postgres"
import * as schema from "./schema.ts"

export type Db = ReturnType<typeof makeDb>["db"]

export function makeDb(url: string, opts: { max?: number; applicationName?: string } = {}) {
  const sql = postgres(url, {
    max: opts.max ?? 10,
    connection: { application_name: opts.applicationName ?? "uchi" },
    // bigint columns come back as bigint
    types: { bigint: postgres.BigInt },
  })
  const db = drizzle(sql, { schema, casing: "snake_case" })
  return { sql, db }
}
