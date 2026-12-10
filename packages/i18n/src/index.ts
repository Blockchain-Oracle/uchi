import { en } from "./en.ts"
import { enApp } from "./en-app.ts"
import { fr } from "./fr.ts"
import { sw } from "./sw.ts"

/** Every message people see, site and app together, in English: the source every language translates. */
export const messages = { ...en, ...enApp } as const

export { en, enApp }
export type MessageKey = keyof typeof messages

/** The languages Uchi reads in (acceptance/S07.md D-S07-11). */
export const LANGS = ["en", "fr", "sw"] as const
export type Lang = (typeof LANGS)[number]
/** Each language's own name, as its speakers write it (the switch shows these). */
export const LANG_NAMES: Record<Lang, string> = { en: "English", fr: "Français", sw: "Kiswahili" }
/** The cookie that carries the choice, shared by the site and the app. */
export const LANG_COOKIE = "uchi_lang"
export const isLang = (v: unknown): v is Lang => typeof v === "string" && LANGS.includes(v as Lang)

/**
 * Words that stay in English in every language: the operator console, what AI apps read (their tools' answers and
 * the card drawn inside them), share images (fetched by crawlers, which carry no cookie) and the brand.
 */
type EnglishOnly =
  | `ops.${string}`
  | `mcp.${string}`
  | `mcpCard.${string}`
  | `og.${string}`
  | `brand.${string}`
export type TranslatedKey = Exclude<MessageKey, EnglishOnly>
/** A language's words: every translated key, no others (a missing or stray key fails the typecheck). */
export type Dictionary = { readonly [K in TranslatedKey]: string }

const DICTIONARIES: Record<Exclude<Lang, "en">, Partial<Record<MessageKey, string>>> = { fr, sw }

/**
 * Which language to read in, asked on every t(), first answer wins:
 * - inside withLang, the language it was given (synchronous work for one account: a push);
 * - inside a scope (services' inLang, across awaits: an email for one account), that account's language;
 * - in a request on the web server, the request's own cookie (instrumentation.ts), so two people rendered at once
 *   never share a language;
 * - in the browser, the cookie read once when this module loads (the first render matches the server's HTML);
 * - otherwise English.
 * The two server sources live on globalThis: Next bundles this module more than once, and every copy must see them.
 */
const SOURCES = Symbol.for("uchi.i18n.lang-sources")
type Source = () => Lang | undefined
type WithSources = { [SOURCES]?: { scope?: Source; request?: Source } }
let pinned: Lang | null = null
const chosen: Lang = browserLang()

function browserLang(): Lang {
  if (typeof document === "undefined") return "en"
  const m = document.cookie.match(new RegExp(`(?:^|; )${LANG_COOKIE}=([a-z]{2})`))
  return isLang(m?.[1]) ? m[1] : "en"
}

/** The language t() reads in right now. */
export function lang(): Lang {
  const s = (globalThis as WithSources)[SOURCES]
  return pinned ?? s?.scope?.() ?? s?.request?.() ?? chosen
}

/** Server start-up: where a scope's language (services) or a request's (the web app) comes from. */
export function setLangSource(kind: "scope" | "request", source: Source): void {
  const g = globalThis as WithSources
  g[SOURCES] = { ...g[SOURCES], [kind]: source }
}

/** Synchronous words for one account outside a request (a push): `fn` must not await. */
export function withLang<T>(l: string | null | undefined, fn: () => T): T {
  const was = pinned
  pinned = isLang(l) ? l : "en"
  try {
    return fn()
  } finally {
    pinned = was
  }
}

/** The BCP 47 tag money, dates and numbers are formatted with, per language. */
export function localeTag(l: Lang = lang()): string {
  return l === "fr" ? "fr-FR" : l === "sw" ? "sw-KE" : "en-GB"
}

type Values = Record<string, string | number>

/** The text for a key in the current language (English where a word stays English), with {name} placeholders filled. */
export function t(key: MessageKey, values: Values = {}): string {
  const l = lang()
  const text = (l === "en" ? undefined : DICTIONARIES[l][key]) ?? messages[key]
  return text.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in values ? String(values[name]) : whole,
  )
}

/** The text for a key built at run time (a condition id), or undefined when there is none. */
export function tMaybe(key: string, values: Values = {}): string | undefined {
  return key in messages ? t(key as MessageKey, values) : undefined
}
