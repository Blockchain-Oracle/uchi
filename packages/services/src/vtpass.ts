/** The one VTpass client of a server process, made from its environment on first use. */
import { VtpassClient, vtpassEnvFrom } from "@uchi/providers"

let client: VtpassClient | null = null
export function vtpass(): VtpassClient {
  if (!client) client = new VtpassClient(vtpassEnvFrom(process.env))
  return client
}
