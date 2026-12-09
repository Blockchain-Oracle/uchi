"use client"
import type { StreamEvent } from "@uchi/api"
import { POLL_MAX_MS, POLL_MIN_MS, STALE_AFTER_MS } from "@uchi/config"
import { useEffect, useRef, useState } from "react"

/**
 * Live updates (D-S02-14): an EventSource on `/api/live?…`; when it drops, polling every 2–4 s until it's back;
 * stops on final states; `stale` after a minute without a word from either.
 */
export function useLive(
  query: string | null,
  onEvent: (e: StreamEvent) => void,
  opts: { poll: () => Promise<void>; done?: boolean },
) {
  const [stale, setStale] = useState(false)
  const heard = useRef(Date.now())
  const handler = useRef(onEvent)
  handler.current = onEvent
  const poll = useRef(opts.poll)
  poll.current = opts.poll

  useEffect(() => {
    if (!query || opts.done) return
    let closed = false
    let source: EventSource | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    const mark = () => {
      heard.current = Date.now()
      setStale(false)
    }
    const pollSoon = () => {
      if (closed || timer) return
      const wait = POLL_MIN_MS + Math.random() * (POLL_MAX_MS - POLL_MIN_MS)
      timer = setTimeout(async () => {
        timer = null
        try {
          await poll.current()
          mark()
        } catch {
          // keep trying; "Not updating" shows after a minute
        }
        if (source?.readyState !== EventSource.OPEN) pollSoon()
      }, wait)
    }
    const open = () => {
      source = new EventSource(`/api/live?${query}`)
      source.onopen = mark
      source.onmessage = (m) => {
        mark()
        try {
          handler.current(JSON.parse(m.data) as StreamEvent)
        } catch {
          // a malformed line is skipped
        }
      }
      source.onerror = () => pollSoon()
    }
    open()
    const check = setInterval(() => {
      if (Date.now() - heard.current > STALE_AFTER_MS) setStale(true)
    }, 5_000)
    // the stream's heartbeat is a comment, which EventSource doesn't surface: an open stream counts as heard
    const keep = setInterval(() => {
      if (source?.readyState === EventSource.OPEN) mark()
    }, 10_000)
    return () => {
      closed = true
      source?.close()
      if (timer) clearTimeout(timer)
      clearInterval(check)
      clearInterval(keep)
    }
  }, [query, opts.done])

  return { stale, retry: () => void poll.current().then(() => setStale(false)) }
}
