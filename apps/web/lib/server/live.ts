import "server-only"
import { CHANNEL } from "@uchi/services"
import { rawSql } from "./db"

type Listener = (version: number) => void
type Hub = { topics: Map<string, Set<Listener>>; started: Promise<void> | null }
const g = globalThis as unknown as { __uchiLive?: Hub }
if (!g.__uchiLive) g.__uchiLive = { topics: new Map(), started: null }
const hub: Hub = g.__uchiLive

/** One LISTEN connection per web process; every stream subscribes to topics on it. */
function start(): Promise<void> {
  if (!hub.started) {
    hub.started = rawSql()
      .listen(CHANNEL, (payload) => {
        let msg: { topic?: string; version?: number }
        try {
          msg = JSON.parse(payload)
        } catch {
          return
        }
        if (!msg.topic) return
        for (const l of hub.topics.get(msg.topic) ?? []) l(msg.version ?? 0)
      })
      .then(() => undefined)
      .catch((e: unknown) => {
        hub.started = null
        throw e
      })
  }
  return hub.started
}

export async function subscribe(topic: string, listener: Listener): Promise<() => void> {
  await start()
  let set = hub.topics.get(topic)
  if (!set) {
    set = new Set()
    hub.topics.set(topic, set)
  }
  set.add(listener)
  return () => {
    set.delete(listener)
    if (set.size === 0) hub.topics.delete(topic)
  }
}
