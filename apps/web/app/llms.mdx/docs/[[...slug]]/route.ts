import { notFound } from "next/navigation"
import { docsLlms, source } from "@/lib/docs/source"

/** A docs page as Markdown (/docs/<page>.md, rewritten here), for Copy Markdown and AI readers. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug?: string[] }> }) {
  const { slug } = await params
  const page = source.getPage(slug)
  if (!page) notFound()
  return new Response(await docsLlms.page(page), {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "cache-control": "public, max-age=300",
      "access-control-allow-origin": "*",
    },
  })
}

export function generateStaticParams() {
  return source.generateParams()
}
