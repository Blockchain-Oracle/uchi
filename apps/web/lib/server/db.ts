import "server-only"
import { type Db, makeDb } from "@uchi/db"
import { LaneOwner, need, setLaneOwner } from "@uchi/services"
import type postgres from "postgres"

type Held = { db: Db; sql: postgres.Sql; lanes: Promise<void> }
const g = globalThis as unknown as { __uchiDb?: Held }

/** One pool per web process (kept across hot reloads in dev). The web owns one lane: the relayer's. */
function held(): Held {
  if (!g.__uchiDb) {
    const { db, sql } = makeDb(need("DATABASE_URL"), { max: 10, applicationName: "uchi-web" })
    const owner = new LaneOwner(sql)
    setLaneOwner(owner)
    const lanes = process.env.RELAYER_KEY
      ? owner
          .claim(["relayer"])
          .then(() => undefined)
          .catch(() => undefined)
      : Promise.resolve()
    g.__uchiDb = { db, sql, lanes }
  }
  return g.__uchiDb
}

export const db = () => held().db
export const rawSql = () => held().sql
export const lanesReady = () => held().lanes
