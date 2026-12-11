import { DOCS_ORIGIN } from "@uchi/config"
import { createGetUrl, llms, loader } from "fumadocs-core/source"
import { lucideIconsPlugin } from "fumadocs-core/source/plugins/lucide-icons"
import { metaSchema, pageSchema } from "fumadocs-core/source/schema"
import { defineDocs } from "fumadocs-mdx/macro"
import { expandChain } from "./chain-facts"

/**
 * The docs at /docs (content/docs), served on docs.uchipay.xyz: five sections shown as tabs (Guide, Card, AI apps,
 * Aevum, Build). Pages keep their processed Markdown, so every page is also plain text for AI readers
 * (/docs/<page>.md, /llms-full.txt). Only the web app imports this.
 */
const docs = defineDocs({
  dir: "content/docs",
  docs: { schema: pageSchema, postprocess: { includeProcessedMarkdown: true } },
  meta: { schema: metaSchema },
})

export const source = loader({
  baseUrl: "/docs",
  source: docs.toFumadocsSource(),
  plugins: [lucideIconsPlugin()],
})

export type DocsPage = (typeof source)["$inferPage"]

// "processed", never "raw": the standalone server has no content/ folder to read from.
export const docsLlms = llms(source, {
  renderPage: async (page) =>
    `# ${page.data.title} (${DOCS_ORIGIN}${page.url})\n\n${page.data.description ?? ""}\n\n${expandChain(await page.data.getText("processed"))}`,
})

const imageUrl = createGetUrl("/og/docs")

/** The link preview of a docs page, drawn on first request and cached. */
export function pageImage(page: { slugs: string[]; locale?: string }) {
  const segments = [...page.slugs, "image.png"]
  return { segments, url: imageUrl(segments, page.locale) }
}
