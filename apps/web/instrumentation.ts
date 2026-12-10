/**
 * Once per server process: t() reads each request's language from its own `uchi_lang` cookie
 * (acceptance/S07.md D-S07-11). Next 16.5 renders server components and the HTML of client components inside
 * `workUnitAsyncStorage.run(requestStore, …)` (app-render.js), the same store `cookies()` reads, so a synchronous t()
 * anywhere in a request gets that request's language and two people rendered at once never share one. Outside a
 * request (start-up, a timer) there is no store and t() reads English. Re-check this file on a Next upgrade.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  const { workUnitAsyncStorage } = await import(
    "next/dist/server/app-render/work-unit-async-storage.external"
  )
  const { isLang, LANG_COOKIE, setLangSource } = await import("@uchi/i18n")
  setLangSource("request", () => {
    const store = workUnitAsyncStorage.getStore()
    const value = store && "cookies" in store ? store.cookies?.get(LANG_COOKIE)?.value : undefined
    return isLang(value) ? value : undefined
  })
}
