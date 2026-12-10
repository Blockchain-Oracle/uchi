"use client"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { t } from "@uchi/i18n"
import { Bell as BellIcon, CheckCheck } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { useMe } from "@/components/app/providers"
import { useHref } from "@/lib/app/base"
import { api, keys, type NoticeRow } from "@/lib/app/client"
import { cn } from "@/lib/app/cn"
import { clock } from "@/lib/app/format"

/**
 * The bell (acceptance/S06.md D-S06-14): the account's notices, newest first, an unread dot, each opening its thing,
 * Mark all read and See all in Activity. Live through the account's stream. Money that arrives also shows as a toast
 * ("Received $5.00") the moment its notice lands.
 */
export function Bell({
  className,
  tone = "paper",
}: {
  className?: string
  tone?: "paper" | "ink"
}) {
  const me = useMe().data
  const href = useHref()
  const router = useRouter()
  const qc = useQueryClient()
  const member = me?.signedIn === true
  const q = useQuery({
    queryKey: keys.notices,
    queryFn: api.notices,
    enabled: member,
    refetchInterval: 30_000,
  })
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const toast = useReceivedToast(q.data?.notices)

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false)
    document.addEventListener("mousedown", away)
    document.addEventListener("keydown", esc)
    return () => {
      document.removeEventListener("mousedown", away)
      document.removeEventListener("keydown", esc)
    }
  }, [open])

  if (!member) return null
  const unread = q.data?.unread ?? 0
  const notices = q.data?.notices ?? []

  async function go(n: NoticeRow) {
    setOpen(false)
    if (!n.read) await api.readNotices(n.id).catch(() => undefined)
    void qc.invalidateQueries({ queryKey: keys.notices })
    router.push(href(n.href))
  }

  return (
    <div ref={box} className={cn("relative", className)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={unread > 0 ? t("bell.labelUnread", { n: unread }) : t("bell.label")}
        className={cn(
          "relative grid size-10 place-items-center rounded-full transition-colors",
          tone === "ink" ? "text-on-ink hover:bg-white/10" : "text-ink hover:bg-wash",
        )}
      >
        <BellIcon className="size-5" aria-hidden />
        {unread > 0 ? (
          <span
            aria-hidden
            className="absolute top-2 right-2 size-2.5 rounded-full bg-live ring-2 ring-paper"
          />
        ) : null}
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label={t("bell.title")}
          // a phone's bar has the account to the bell's right: the panel spans the screen under it, not from the bell
          className="fixed inset-x-3 top-[calc(max(env(safe-area-inset-top),0.75rem)+3.25rem)] z-50 flex max-h-[min(70dvh,560px)] flex-col overflow-hidden rounded-xl border border-rule bg-card text-ink shadow-[0_18px_50px_-20px_rgba(20,20,20,0.35)] sm:absolute sm:inset-x-auto sm:top-12 sm:right-0 sm:w-[380px]"
        >
          <div className="flex items-center justify-between gap-3 border-b border-rule px-4 py-3">
            <p className="font-display text-[18px] font-semibold tracking-[-0.02em]">
              {t("bell.title")}
            </p>
            {unread > 0 ? (
              <button
                type="button"
                onClick={async () => {
                  // read at once on screen, then confirmed by the server
                  qc.setQueryData(keys.notices, (d: typeof q.data) =>
                    d
                      ? { ...d, unread: 0, notices: d.notices.map((n) => ({ ...n, read: true })) }
                      : d,
                  )
                  await api.readNotices().catch(() => undefined)
                  void qc.invalidateQueries({ queryKey: keys.notices })
                }}
                className="inline-flex items-center gap-1.5 text-body-sm font-semibold text-mute hover:text-ink"
              >
                <CheckCheck className="size-4" aria-hidden />
                {t("bell.readAll")}
              </button>
            ) : null}
          </div>
          {notices.length === 0 ? (
            <p className="px-4 py-8 text-center text-body-sm text-mute">{t("bell.empty")}</p>
          ) : (
            <ul className="min-h-0 flex-1 overflow-y-auto py-1">
              {notices.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => void go(n)}
                    className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-paper"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "mt-1.5 size-2 shrink-0 rounded-full",
                        n.read ? "bg-transparent" : "bg-live",
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-semibold text-pretty">{n.title}</span>
                      {n.body ? (
                        <span className="mt-0.5 block text-body-sm text-pretty text-mute">
                          {n.body}
                        </span>
                      ) : null}
                      <span className="mt-1 block text-[12px] text-mute">{clock(n.createdAt)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Link
            href={href("/activity")}
            onClick={() => setOpen(false)}
            className="border-t border-rule px-4 py-3 text-center text-body-sm font-semibold hover:bg-paper"
          >
            {t("bell.all")}
          </Link>
        </div>
      ) : null}
      {toast ? (
        <output className="fixed bottom-28 left-1/2 z-[60] -translate-x-1/2 rounded-full bg-ink px-5 py-3 text-[15px] font-semibold text-on-ink shadow-lg lg:bottom-10">
          {toast}
        </output>
      ) : null}
    </div>
  )
}

/** A "Received" notice that arrives while the app is open shows once as a toast (not ones that were there already). */
function useReceivedToast(notices: NoticeRow[] | undefined): string | null {
  const seen = useRef<Set<string> | null>(null)
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    if (!notices) return
    if (seen.current === null) {
      seen.current = new Set(notices.map((n) => n.id))
      return
    }
    const fresh = notices.find((n) => n.kind === "received" && !seen.current?.has(n.id))
    for (const n of notices) seen.current.add(n.id)
    if (!fresh) return
    setText(fresh.title)
    const timer = setTimeout(() => setText(null), 5_000)
    return () => clearTimeout(timer)
  }, [notices])
  return text
}
