import { createFromSource } from "fumadocs-core/search/server"
import { source } from "@/lib/docs/source"

/** Docs search (⌘K on docs.uchipay.xyz): every page's headings and text. */
export const { GET } = createFromSource(source)
