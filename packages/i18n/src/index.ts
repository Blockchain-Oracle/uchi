import { en } from "./en.ts"

export { en }
export type MessageKey = keyof typeof en

type Values = Record<string, string | number>

/** The text for a key, with {name} placeholders filled. */
export function t(key: MessageKey, values: Values = {}): string {
  return en[key].replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in values ? String(values[name]) : whole,
  )
}
