"use client"
import { useSyncExternalStore } from "react"

const never = () => () => undefined

/**
 * False on the server and during hydration, true after. Times are written in the viewer's own clock, which the
 * server (UTC) can't know: a page rendered on the server shows them only once this is true.
 */
export const useHydrated = () =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  )
