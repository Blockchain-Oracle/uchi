import { docsLlms } from "@/lib/docs/source"

/** Every docs page in one plain-text file, for AI reviewers (llmstxt.org's llms-full.txt). */
export async function GET() {
  return new Response(await docsLlms.full(), {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=300",
      "access-control-allow-origin": "*",
    },
  })
}
