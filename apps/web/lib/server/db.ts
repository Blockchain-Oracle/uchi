import "server-only"
import { type Db, makeDb } from "@uchi/db"
import { need } from "@uchi/services"
import type postgres from "postgres"

type Held = { db: Db; sql: postgres.Sql }
const g = globalThis as unknown as { __uchiDb?: Held }

/**
 * One pool per web process (kept across hot reloads in dev). The web owns no lane: every send from Uchi's keys is the
 * worker's (the relayer's work is queued, S04), so a web deploy never cuts a transaction short.
 */
function held(): Held {
  if (!g.__uchiDb) {
    const { db, sql } = makeDb(need("DATABASE_URL"), { max: 10, applicationName: "uchi-web" })
    g.__uchiDb = { db, sql }
  }
  return g.__uchiDb
}

export const db = () => held().db
export const rawSql = () => held().sql
