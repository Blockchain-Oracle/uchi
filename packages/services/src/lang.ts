import { AsyncLocalStorage } from "node:async_hooks"
import { account, type Db } from "@uchi/db"
import { isLang, type Lang, setLangSource } from "@uchi/i18n"
import { and, eq, ne } from "drizzle-orm"

/**
 * One account's language across awaits (an email rendered from database reads): t() inside reads in it
 * (acceptance/S07.md D-S07-11). One store per process, on globalThis, so every bundled copy of this module shares it.
 */
const KEY = Symbol.for("uchi.services.lang-scope")
const g = globalThis as { [KEY]?: AsyncLocalStorage<Lang> }
g[KEY] ??= new AsyncLocalStorage<Lang>()
const scope = g[KEY]
setLangSource("scope", () => scope.getStore())

/** Runs `fn`, and everything it awaits, in `l` (English for anything else). */
export function inLang<T>(l: string | null | undefined, fn: () => Promise<T>): Promise<T> {
  return scope.run(isLang(l) ? l : "en", fn)
}

/**
 * The account keeps the language last chosen on a signed-in device, for its emails and pushes: one guarded update,
 * written only when it differs (the app's layout calls it on every full page load).
 */
export async function rememberLang(db: Db, accountId: string, l: Lang): Promise<void> {
  await db
    .update(account)
    .set({ lang: l })
    .where(and(eq(account.id, accountId), ne(account.lang, l)))
}
