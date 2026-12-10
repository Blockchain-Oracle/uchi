/**
 * Web NFC (Chrome on Android): writes the sticker's address and locks the tag. Both calls wait for a tag to touch the
 * phone; `makeReadOnly` needs Chrome 100 and can't be undone. Shapes from MDN NDEFReader.write and Chrome's Web NFC
 * article (developer.chrome.com/docs/capabilities/nfc).
 */
type NdefReader = {
  write(
    message: { records: { recordType: "url"; data: string }[] },
    options?: { overwrite?: boolean; signal?: AbortSignal },
  ): Promise<void>
  makeReadOnly(options?: { signal?: AbortSignal }): Promise<void>
}
type NdefReaderClass = new () => NdefReader

const reader = (): NdefReaderClass | null =>
  typeof window !== "undefined" && "NDEFReader" in window
    ? ((window as unknown as { NDEFReader: NdefReaderClass }).NDEFReader ?? null)
    : null

/** True where this browser can write and lock a sticker itself. */
export const canWriteNfc = () => reader() !== null

/** Writes or locks the sticker, waiting for it to touch the phone. */
export type RunNfc = (what: "write" | "lock") => Promise<void>

export type NfcProblem = "permission" | "off" | "moved" | "unsupported" | "other" | "stopped"

/** The words for a failed write or lock (flows/tap-sticker.md: errors stay inside the dialog). */
export function nfcProblem(e: unknown): NfcProblem {
  const name = e instanceof DOMException || e instanceof Error ? e.name : ""
  if (name === "AbortError") return "stopped"
  if (name === "NotAllowedError") return "permission"
  if (name === "NotReadableError") return "off"
  if (name === "NetworkError") return "moved"
  if (name === "NotSupportedError") return "unsupported"
  return "other"
}

export async function writeUrl(url: string, signal: AbortSignal): Promise<void> {
  const R = reader()
  if (!R) throw new DOMException("no Web NFC", "NotSupportedError")
  await new R().write({ records: [{ recordType: "url", data: url }] }, { signal })
}

export async function lockTag(signal: AbortSignal): Promise<void> {
  const R = reader()
  if (!R) throw new DOMException("no Web NFC", "NotSupportedError")
  await new R().makeReadOnly({ signal })
}
