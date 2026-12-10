/** A switch: a checkbox drawn as a track and a knob, with its label and one muted line (DESIGN.md § Components). */
export function Switch({
  id,
  on,
  onChange,
  label,
  line,
  disabled = false,
}: {
  id: string
  on: boolean
  onChange: (on: boolean) => void
  label: string
  line?: string
  disabled?: boolean
}) {
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-center justify-between gap-4 py-2 has-disabled:cursor-not-allowed"
    >
      <span className="min-w-0">
        <span className="block text-[15px] font-semibold">{label}</span>
        {line ? <span className="block text-body-sm text-mute">{line}</span> : null}
      </span>
      <span className="relative inline-flex h-7 w-12 shrink-0 items-center">
        <input
          id={id}
          type="checkbox"
          role="switch"
          aria-checked={on}
          checked={on}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="peer sr-only"
        />
        <span className="absolute inset-0 rounded-full bg-rule transition-colors peer-checked:bg-ink peer-disabled:opacity-50 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink" />
        <span className="absolute left-1 size-5 rounded-full bg-card shadow-sm transition-transform peer-checked:translate-x-5" />
      </span>
    </label>
  )
}
