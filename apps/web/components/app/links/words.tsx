"use client"
import { LINK_LIMITS } from "@uchi/config"
import { t } from "@uchi/i18n"

/** Who is asking and a note: the words on a pay link, when it is made and when it is edited. */
export function LinkWords({
  askedBy,
  onAskedBy,
  note,
  onNote,
}: {
  askedBy: string
  onAskedBy: (v: string) => void
  note: string
  onNote: (v: string) => void
}) {
  return (
    <>
      <label className="flex flex-col gap-1.5">
        <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[14px] font-semibold">
          {t("link.askedBy")}
          <span className="font-normal text-mute">{t("link.askedBy.help")}</span>
        </span>
        <input
          value={askedBy}
          onChange={(e) => onAskedBy(e.target.value)}
          maxLength={LINK_LIMITS.askedByMax}
          aria-label={t("link.askedBy")}
          autoComplete="given-name"
          className="h-14 rounded-2xl border border-input bg-card px-4 text-[16px] outline-none focus:border-ink focus:ring-3 focus:ring-ink/15"
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[14px] font-semibold">
          <span>
            {t("link.note")}{" "}
            <span className="font-normal text-mute">({t("link.note.optional")})</span>
          </span>
          <span className="digits text-[12px] font-normal text-mute">
            {note.length}/{LINK_LIMITS.noteMax}
          </span>
        </span>
        <input
          value={note}
          onChange={(e) => onNote(e.target.value)}
          maxLength={LINK_LIMITS.noteMax}
          aria-label={t("link.note")}
          placeholder={t("link.note.placeholder")}
          className="h-14 rounded-2xl border border-input bg-card px-4 text-[16px] outline-none placeholder:text-mute/70 focus:border-ink focus:ring-3 focus:ring-ink/15"
        />
      </label>
    </>
  )
}
