"use client"
import { useEffect } from "react"

declare global {
  interface Window {
    __printReady?: boolean
  }
}

/** Tells the printer the page is ready once its fonts have loaded (Gotenberg waits for `window.__printReady`). */
export function PrintReady() {
  useEffect(() => {
    void document.fonts.ready.then(() => {
      window.__printReady = true
    })
  }, [])
  return null
}
