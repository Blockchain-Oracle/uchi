"use client"
import { t } from "@uchi/i18n"
import { X } from "lucide-react"
import { type ReactNode, useEffect, useRef } from "react"
import { cn } from "@/lib/app/cn"

/**
 * A bottom sheet on phones and a panel down the right side from 1024 px, the page still in view beside it
 * (DESIGN.md § Components, Review sheet), on the native <dialog>: focus moves in and is kept there, Escape closes it,
 * the page behind is inert.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
  locked = false,
  className,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  /** While signing, the sheet can't be dismissed. */
  locked?: boolean
  className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      d.showModal()
      // focus the sheet itself, not its first button: Tab reaches Close next, and no ring shows on opening
      d.focus({ preventScroll: true })
    }
    if (!open && d.open) d.close()
  }, [open])

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the click is on the backdrop only; Escape closes it through the dialog's own cancel event
    <dialog
      ref={ref}
      tabIndex={-1}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        if (!locked) onClose()
      }}
      onClick={(e) => {
        // a press on the backdrop closes it
        if (e.target === ref.current && !locked) onClose()
      }}
      className={cn("sheet", className)}
    >
      <div className="flex items-center justify-between gap-3 px-5 pt-5 lg:px-6 lg:pt-6">
        <h2 className="font-display text-[26px] leading-tight font-semibold tracking-[-0.04em]">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          disabled={locked}
          aria-label={t("app.close")}
          className="grid size-11 place-items-center rounded-full text-ink transition-colors hover:bg-wash disabled:opacity-40"
        >
          <X className="size-5" aria-hidden />
        </button>
      </div>
      <div className="px-5 pt-4 pb-[max(20px,env(safe-area-inset-bottom))] lg:px-6 lg:pb-6">
        {children}
      </div>
    </dialog>
  )
}
