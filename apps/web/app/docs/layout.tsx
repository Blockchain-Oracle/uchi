import { DocsLayout } from "fumadocs-ui/layouts/notebook"
import { RootProvider } from "fumadocs-ui/provider/next"
import type { ReactNode } from "react"
import { docsOptions } from "@/lib/docs/layout"
import { source } from "@/lib/docs/source"

/**
 * The docs shell (docs.uchipay.xyz): Fumadocs' Notebook layout, the five sections as tabs in the top bar, a sidebar
 * below, search on ⌘K. Light only, like every Uchi surface: the theme provider is off and nothing sets `.dark`.
 */
export default function DocsShell({ children }: { children: ReactNode }) {
  const { nav, ...base } = docsOptions()
  return (
    <RootProvider theme={{ enabled: false }}>
      <DocsLayout
        {...base}
        nav={{ ...nav, mode: "top" }}
        tabMode="navbar"
        tabs={{
          transform: (tab) => ({
            ...tab,
            title: (
              <span className="inline-flex items-center gap-1.5 [&_svg]:size-4">
                {tab.icon}
                {tab.title}
              </span>
            ),
          }),
        }}
        tree={source.getPageTree()}
      >
        {children}
      </DocsLayout>
    </RootProvider>
  )
}
