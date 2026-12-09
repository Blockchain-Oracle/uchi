/**
 * Joins class names, skipping the empty ones. It does not resolve conflicts: a base `hidden` passed to a component
 * that sets its own `flex` or `inline-flex` loses, so hide with a breakpoint variant (`max-sm:hidden`) instead.
 */
export const cn = (...parts: (string | false | null | undefined)[]) =>
  parts.filter(Boolean).join(" ")
