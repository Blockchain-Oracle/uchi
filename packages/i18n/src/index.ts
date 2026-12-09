import { en } from "./en.ts"
import { enApp } from "./en-app.ts"

/** Every message people see, site and app together. */
export const messages = { ...en, ...enApp } as const

export { en, enApp }
export type MessageKey = keyof typeof messages

type Values = Record<string, string | number>

/** The text for a key, with {name} placeholders filled. */
export function t(key: MessageKey, values: Values = {}): string {
  return messages[key].replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in values ? String(values[name]) : whole,
  )
}

/** The text for a key built at run time (a condition id), or undefined when there is none. */
export function tMaybe(key: string, values: Values = {}): string | undefined {
  return key in messages ? t(key as MessageKey, values) : undefined
}
