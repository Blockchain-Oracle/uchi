"use client"
import { createContext, type ReactNode, useCallback, useContext } from "react"

/**
 * The app's pages answer at `/` on app.uchipay.xyz and at `/app/…` anywhere else (localhost, the apex): every link
 * inside the app goes through `useHref` so it reads right on both.
 */
const Base = createContext("/app")

export function AppBaseProvider({ base, children }: { base: string; children: ReactNode }) {
  return <Base.Provider value={base}>{children}</Base.Provider>
}

export function useHref() {
  const base = useContext(Base)
  return useCallback((path: string) => (path === "/" ? base || "/" : `${base}${path}`), [base])
}

/** The base itself, for code that strips it from a pathname. */
export function useBase() {
  return useContext(Base)
}
