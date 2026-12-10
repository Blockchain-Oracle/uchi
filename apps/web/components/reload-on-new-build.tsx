"use client"
import { useEffect } from "react"

const KEY = "uchi:reloaded-for-build"
const CHUNK_FAILED =
  /ChunkLoadError|Loading chunk|dynamically imported module|Importing a module script failed/i

/**
 * After a deploy, a page opened on the build before can't load the code it fetches later (the old files are gone, so a
 * button does nothing): the page reloads onto the new build, at most once a minute so a real outage can't loop it.
 */
export function ReloadOnNewBuild() {
  useEffect(() => {
    const reload = () => {
      const last = Number(sessionStorage.getItem(KEY) ?? 0)
      if (Date.now() - last < 60_000) return
      sessionStorage.setItem(KEY, String(Date.now()))
      location.reload()
    }
    // a script tag of ours that failed to load (a 404 served as text): seen in the capture phase
    const onError = (e: Event) => {
      const el = e.target
      if (el instanceof HTMLScriptElement && el.src.includes("/_next/static/")) reload()
      else if (e instanceof ErrorEvent && CHUNK_FAILED.test(e.message)) reload()
    }
    const onRejection = (e: PromiseRejectionEvent) => {
      const r: unknown = e.reason
      if (CHUNK_FAILED.test(r instanceof Error ? `${r.name} ${r.message}` : String(r))) reload()
    }
    window.addEventListener("error", onError, true)
    window.addEventListener("unhandledrejection", onRejection)
    return () => {
      window.removeEventListener("error", onError, true)
      window.removeEventListener("unhandledrejection", onRejection)
    }
  }, [])
  return null
}
