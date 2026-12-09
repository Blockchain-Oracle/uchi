/** Uchi's mark: a lowercase u on royal blue, with the lime "delivered" dot. */
export function UchiMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="9" className="fill-royal" />
      <path
        d="M10.5 9.5v7a5.5 5.5 0 0 0 11 0v-7"
        className="fill-none stroke-white"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <circle cx="25" cy="25" r="2.6" className="fill-lime" />
    </svg>
  )
}
