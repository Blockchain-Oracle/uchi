/**
 * Runs the app's migrations under an advisory lock, so two containers starting together don't race. The worker
 * calls this at start (deploy order: worker → indexer → web).
 */
import { drizzle } from "drizzle-orm/postgres-js"
import { migrate } from "drizzle-orm/postgres-js/migrator"
import postgres from "postgres"

const LOCK = 7_204_455_001

/** Where the migrations live (the worker runs them at start; the web never imports this file). */
export const MIGRATIONS_FOLDER = new URL("../migrations", import.meta.url).pathname

export async function migrateApp(url: string, migrationsFolder: string): Promise<void> {
  const sql = postgres(url, { max: 1, onnotice: () => undefined })
  try {
    await sql`select pg_advisory_lock(${LOCK})`
    await migrate(drizzle(sql), {
      migrationsFolder,
      migrationsSchema: "drizzle",
      migrationsTable: "__drizzle_migrations",
    })
    await sql`select pg_advisory_unlock(${LOCK})`
  } finally {
    await sql.end()
  }
}
