"use client"
import { APEX_DOMAIN } from "@uchi/config"
import { LANG_COOKIE, LANG_NAMES, LANGS, type Lang, lang, t } from "@uchi/i18n"
import { ChevronDown, Globe } from "lucide-react"
import { cn } from "@/lib/app/cn"

/**
 * The language switch (acceptance/S07.md D-S07-11). The choice is a cookie shared by the site and the app (the apex
 * domain), read by the server on the next load; a reload redraws every word, module-level ones included. A signed-in
 * account takes the language at that load (the app's layout), for its emails and pushes.
 */
export function chooseLang(l: Lang): void {
  if (l === lang()) return
  const shared = location.hostname.endsWith(APEX_DOMAIN) ? `; Domain=${APEX_DOMAIN}` : ""
  const secure = location.protocol === "https:" ? "; Secure" : ""
  // biome-ignore lint/suspicious/noDocumentCookie: a plain preference the server reads on the next load; no store needed
  document.cookie = `${LANG_COOKIE}=${l}; Path=/; Max-Age=31536000; SameSite=Lax${shared}${secure}`
  location.reload()
}

/** Three choices in a row, each in its own language: the site's footer and phone menu, the app's account menu. */
export function LangChoices({ onInk = false, className }: { onInk?: boolean; className?: string }) {
  const now = lang()
  return (
    <fieldset className={cn("m-0 flex min-w-0 items-center gap-1 border-0 p-0", className)}>
      <legend className="sr-only">{t("nav.lang")}</legend>
      <Globe
        className={cn("mr-1 size-4 shrink-0", onInk ? "text-on-ink/55" : "text-mute")}
        aria-hidden
      />
      {LANGS.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          aria-pressed={l === now}
          onClick={() => chooseLang(l)}
          className={cn(
            "hit-44 inline-flex h-8 items-center rounded-full px-3 text-[14px] font-medium transition-colors",
            onInk
              ? "text-on-ink/65 hover:text-on-ink aria-pressed:bg-on-ink/12 aria-pressed:text-on-ink"
              : "text-mute hover:text-ink aria-pressed:bg-wash aria-pressed:text-ink",
          )}
        >
          {LANG_NAMES[l]}
        </button>
      ))}
    </fieldset>
  )
}

/** A compact select for a header: the language's own name, a native list on every device. */
export function LangSelect({ onInk = false, className }: { onInk?: boolean; className?: string }) {
  return (
    <label
      className={cn(
        "relative inline-flex h-11 items-center gap-1.5 rounded-full pr-8 pl-3.5 text-[14px] font-medium transition-colors focus-within:ring-2",
        onInk
          ? "bg-on-ink/10 text-on-ink hover:bg-on-ink/15 focus-within:ring-on-ink/40"
          : "border border-rule bg-card text-ink hover:bg-paper focus-within:ring-ink/20",
        className,
      )}
    >
      <Globe className="size-4 shrink-0" aria-hidden />
      <span className="sr-only">{t("nav.lang")}</span>
      <select
        value={lang()}
        onChange={(e) => chooseLang(e.target.value as Lang)}
        className="absolute inset-0 cursor-pointer appearance-none opacity-0"
      >
        {LANGS.map((l) => (
          <option key={l} value={l} lang={l}>
            {LANG_NAMES[l]}
          </option>
        ))}
      </select>
      <span aria-hidden className="uppercase">
        {lang()}
      </span>
      <ChevronDown className="pointer-events-none absolute right-3 size-3.5" aria-hidden />
    </label>
  )
}
