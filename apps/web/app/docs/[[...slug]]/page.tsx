import { DOCS_ORIGIN, REPO_URL } from "@uchi/config"
import { t } from "@uchi/i18n"
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover,
} from "fumadocs-ui/layouts/notebook/page"
import { createRelativeLink } from "fumadocs-ui/mdx"
import type { Metadata } from "next"
import { notFound, redirect } from "next/navigation"
import { docsComponents } from "@/components/docs/mdx"
import { pageImage, source } from "@/lib/docs/source"

/** One docs page: title, the one-line pitch, Copy Markdown / Open in ChatGPT or Claude, then the page. */
export default async function DocsRoute(props: { params: Promise<{ slug?: string[] }> }) {
  const params = await props.params
  // /docs alone opens the guide's first page
  if (!params.slug?.length) redirect("/docs/guide")
  const page = source.getPage(params.slug)
  if (!page) notFound()

  const MDX = page.data.body
  const markdownUrl = `${page.url}.md`
  return (
    <DocsPage
      toc={page.data.toc}
      full={page.data.full}
      breadcrumb={{ includeRoot: true }}
      tableOfContent={{ style: "clerk" }}
    >
      <DocsTitle className="text-[34px] leading-[1.08] sm:text-[40px]">{page.data.title}</DocsTitle>
      <DocsDescription className="mb-0 text-[17px] leading-7 text-body">
        {page.data.description}
      </DocsDescription>
      <div className="flex flex-row flex-wrap items-center gap-2 border-b border-rule pb-6">
        <MarkdownCopyButton markdownUrl={markdownUrl} />
        <ViewOptionsPopover
          markdownUrl={markdownUrl}
          pageUrl={`${DOCS_ORIGIN}${page.url}`}
          githubUrl={`${REPO_URL}/blob/main/apps/web/content/docs/${page.path}`}
        />
      </div>
      <DocsBody>
        <MDX components={docsComponents({ a: createRelativeLink(source, page) })} />
      </DocsBody>
    </DocsPage>
  )
}

export function generateStaticParams() {
  return source.generateParams()
}

export async function generateMetadata(props: {
  params: Promise<{ slug?: string[] }>
}): Promise<Metadata> {
  const params = await props.params
  const page = source.getPage(params.slug)
  if (!page) notFound()
  const image = pageImage(page).url
  return {
    title: `${page.data.title} · ${t("brand.name")} ${t("nav.docs")}`,
    description: page.data.description,
    alternates: {
      canonical: `${DOCS_ORIGIN}${page.url}`,
      types: { "text/markdown": `${page.url}.md` },
    },
    openGraph: { title: page.data.title, description: page.data.description, images: image },
    twitter: { card: "summary_large_image", images: image },
  }
}
