/**
 * The card's line to the host (MCP Apps: JSON-RPC 2.0 over postMessage with the parent frame), in a few lines instead
 * of the SDK's bundled client: initialize, the tool result the host hands over, tools/call, update-model-context,
 * open-link and size changes. ChatGPT's own `window.openai` is used where it is there and the bridge is not.
 */
type Json = Record<string, unknown>
export type ToolResult = {
  structuredContent?: Json
  _meta?: Json
  content?: { type: string; text?: string }[]
  isError?: boolean
}
type OpenAi = {
  toolOutput?: Json | null
  toolResponseMetadata?: Json | null
  callTool?: (name: string, args: Json) => Promise<ToolResult>
  openExternal?: (o: { href: string }) => void
}

const openai = () => (window as unknown as { openai?: OpenAi }).openai
let seq = 0
const pending = new Map<number, { ok: (v: unknown) => void; fail: (e: unknown) => void }>()
let onResult: ((r: ToolResult) => void) | null = null

const post = (m: Json) => window.parent.postMessage({ jsonrpc: "2.0", ...m }, "*")

window.addEventListener("message", (e) => {
  if (e.source !== window.parent) return
  const m = e.data as {
    jsonrpc?: string
    id?: number
    method?: string
    params?: Json
    result?: unknown
    error?: { message?: string }
  }
  if (m?.jsonrpc !== "2.0") return
  if (m.method === undefined && typeof m.id === "number") {
    const p = pending.get(m.id)
    if (!p) return
    pending.delete(m.id)
    if (m.error) p.fail(new Error(m.error.message ?? "host error"))
    else p.ok(m.result)
    return
  }
  // the host's own requests (ping, teardown) get an empty answer
  if (m.method && m.id !== undefined) post({ id: m.id, result: {} })
  if (m.method === "ui/notifications/tool-result" && m.params) onResult?.(m.params as ToolResult)
})

function request<T>(method: string, params: Json, ms = 30_000): Promise<T> {
  const id = ++seq
  return new Promise<T>((ok, fail) => {
    pending.set(id, { ok: ok as (v: unknown) => void, fail })
    post({ id, method, params })
    setTimeout(() => {
      if (pending.delete(id)) fail(new Error("host timeout"))
    }, ms)
  })
}

export async function connect(take: (r: ToolResult) => void): Promise<void> {
  onResult = take
  const oa = openai()
  if (oa?.toolOutput) {
    take({ structuredContent: oa.toolOutput, _meta: oa.toolResponseMetadata ?? undefined })
    window.addEventListener("openai:set_globals", () => {
      const now = openai()
      if (now?.toolOutput)
        take({ structuredContent: now.toolOutput, _meta: now.toolResponseMetadata ?? undefined })
    })
  }
  try {
    await request(
      "ui/initialize",
      {
        appInfo: { name: "uchi-card", version: "1.0.0" },
        appCapabilities: {},
        protocolVersion: "2026-01-26",
      },
      8000,
    )
    post({ method: "ui/notifications/initialized", params: {} })
  } catch {
    // a host without the bridge (or ChatGPT's own API alone): the card still draws what it was given
  }
  let last = ""
  const size = () => {
    const h = Math.ceil(document.documentElement.getBoundingClientRect().height)
    const w = Math.ceil(document.documentElement.getBoundingClientRect().width)
    const key = `${w}x${h}`
    if (key === last) return
    last = key
    post({ method: "ui/notifications/size-changed", params: { width: w, height: h } })
  }
  new ResizeObserver(size).observe(document.documentElement)
  size()
}

export function callTool(name: string, args: Json): Promise<ToolResult> {
  const oa = openai()
  if (oa?.callTool) return oa.callTool(name, args)
  return request<ToolResult>("tools/call", { name, arguments: args })
}

export function updateModelContext(text: string): Promise<unknown> {
  return request("ui/update-model-context", { content: [{ type: "text", text }] }, 8000)
}

export function openLink(url: string): void {
  const oa = openai()
  if (oa?.openExternal) {
    oa.openExternal({ href: url })
    return
  }
  request("ui/open-link", { url }, 8000).catch(() => window.open(url, "_blank", "noopener"))
}
