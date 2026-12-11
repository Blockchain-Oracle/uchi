import { HOSTS } from "@uchi/config"
import { t } from "@uchi/i18n"
import { notFound } from "next/navigation"
import { pageImage, source } from "@/lib/docs/source"
import { docsImage } from "@/lib/server/og"

/** A docs page's link preview (/og/docs/<page>/image.png). */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await params
  const page = source.getPage(slug.slice(0, -1))
  if (!page) notFound()
  // the section (a root folder, shown as a tab) whose pages share this page's first segment
  const top = `/docs/${page.slugs[0] ?? ""}`
  const root = source
    .getPageTree()
    .children.find(
      (node) =>
        node.type === "folder" &&
        node.children.some(
          (c) => c.type === "page" && (c.url === top || c.url.startsWith(`${top}/`)),
        ),
    )
  return docsImage({
    label: t("nav.docs"),
    section: root && typeof root.name === "string" ? root.name : t("nav.docs"),
    title: page.data.title,
    description: page.data.description ?? "",
    foot: HOSTS.docs,
  })
}

export function generateStaticParams() {
  return source.getPages().map((page) => ({ slug: pageImage(page).segments }))
}
